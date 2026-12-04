import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import ts from 'typescript';

const transferSource = await readFile(new URL('./attachmentTransfer.ts', import.meta.url), 'utf8');
const validationSource = await readFile(new URL('./uploadFile.ts', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const photo = () => new File(['photo bytes'], 'Fotografia á.png', { type: 'image/png', lastModified: 123 });
const target = { userId: 'seller-a', prefix: 'cadastro/one' };
const httpError = status => ({ originalResponse: { getStatus: () => status } });

function fixture() {
  const state = {
    uploads: [], requests: [], logs: [], infoCalls: [], sessionCalls: 0,
    token: 'test-token-initial', userId: target.userId, info: null, infoError: null,
  };
  const supabase = {
    auth: { getSession: async () => {
      state.sessionCalls++;
      return { data: { session: state.token ? { access_token: state.token, user: { id: state.userId } } : null }, error: null };
    } },
    storage: { from: bucket => ({ info: async path => {
      state.infoCalls.push({ bucket, path });
      return { data: state.info, error: state.infoError };
    } }) },
  };
  class Upload {
    constructor(file, options) {
      this.file = file;
      this.options = options;
      this.starts = 0;
      this.aborts = [];
      state.uploads.push(this);
    }
    start() {
      this.starts++;
      this.currentRequest = {};
      const headers = this.currentRequest;
      void Promise.resolve().then(async () => {
        try {
          await this.options.onBeforeRequest({ setHeader: (key, value) => { headers[key] = value; } });
          state.requests.push(headers);
          this.options.onProgress(5, this.file.size);
        } catch (causingError) { this.options.onError({ causingError }); }
      });
    }
    abort(terminate) { this.aborts.push(terminate); return Promise.resolve(); }
  }
  const evaluate = (source, modules) => {
    const module = { exports: {} };
    const output = ts.transpileModule(source.replace('import.meta.env.VITE_SUPABASE_URL', JSON.stringify('https://test-project.supabase.co')), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText;
    runInNewContext(output, {
      module, exports: module.exports, require: name => {
        assert.ok(name in modules, `Unexpected import: ${name}`);
        return modules[name];
      },
      File, URL, crypto: webcrypto, console: {
        error: (...args) => state.logs.push(args), info: (...args) => state.logs.push(args),
      },
    });
    return module.exports;
  };
  const validation = evaluate(validationSource, { '../lib/supabase': { supabase } });
  const api = evaluate(transferSource, { '../lib/supabase': { supabase }, './uploadFile': validation, 'tus-js-client': { Upload } });
  return { ...api, state };
}

test('materializes provider bytes once before upload; keeps independent file for manual retry', async () => {
  const { createAttachmentTransfer, state } = fixture();
  const original = photo();
  let reads = 0;
  const originalRead = original.arrayBuffer.bind(original);
  original.arrayBuffer = () => { reads++; return originalRead(); };
  const transfer = createAttachmentTransfer(original, target);
  const firstRead = transfer.read();
  assert.equal(transfer.read(), firstRead);
  const retained = await firstRead;
  assert.notEqual(retained, original);
  assert.equal(await retained.text(), 'photo bytes');
  assert.ok(retained.uploadOperationId);
  original.arrayBuffer = () => { throw new Error('provider is no longer available'); };
  const progress = [];
  const first = transfer.send(value => progress.push(value));
  assert.equal(transfer.send(() => {}), first);
  await tick();
  const upload = state.uploads[0];
  assert.equal(upload.file, retained);
  assert.equal(upload.options.endpoint, 'https://test-project.storage.supabase.co/storage/v1/upload/resumable');
  assert.equal(upload.options.retryDelays, null);
  assert.equal(upload.options.uploadDataDuringCreation, true);
  assert.equal(upload.options.chunkSize, 6 * 1024 * 1024);
  assert.equal(upload.options.headers['x-upsert'], 'false');
  upload.options.onError(httpError(503));
  await assert.rejects(first, error => error.stage === 'upload' && error.retryable);
  await tick();
  assert.equal(upload.starts, 1, 'there is no automatic retry');
  const retry = transfer.send(value => progress.push(value));
  await tick();
  assert.equal(state.uploads.length, 1);
  assert.equal(upload.starts, 2);
  upload.options.onSuccess();
  const result = await retry;
  assert.equal(result.path, upload.options.metadata.objectName);
  assert.equal(result.nome, original.name);
  assert.equal(progress.at(-1), 100);
  assert.equal(reads, 1);
  assert.equal(await transfer.send(() => {}), result, 'completed object is not uploaded again');
  assert.equal(upload.starts, 2);
});

test('unreadable, incomplete and invalid files never start an upload', async () => {
  for (const scenario of ['inaccessible', 'incomplete', 'type', 'size']) {
    const { createAttachmentTransfer, state } = fixture();
    const file = scenario === 'type' ? new File(['x'], 'script.txt', { type: 'text/plain' })
      : scenario === 'size' ? new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' }) : photo();
    if (scenario === 'inaccessible') file.arrayBuffer = async () => { throw new Error('NotReadableError'); };
    if (scenario === 'incomplete') file.arrayBuffer = async () => new ArrayBuffer(1);
    const transfer = createAttachmentTransfer(file, target);
    await assert.rejects(transfer.send(() => {}), error =>
      error.stage === (['type', 'size'].includes(scenario) ? 'validation' : 'read') && !error.retryable);
    assert.equal(state.uploads.length, 0);
    assert.equal(state.requests.length, 0);
  }
});

test('refreshes credentials for each request and rejects a changed account', async () => {
  const { createAttachmentTransfer, state } = fixture();
  const transfer = createAttachmentTransfer(photo(), target);
  const send = transfer.send(() => {});
  await tick();
  const upload = state.uploads[0];
  assert.equal(state.requests[0].authorization, 'Bearer test-token-initial');
  state.token = 'test-token-renewed';
  const headers = {};
  await upload.options.onBeforeRequest({ setHeader: (key, value) => { headers[key] = value; } });
  assert.equal(headers.authorization, 'Bearer test-token-renewed');
  upload.options.onError(httpError(500));
  await assert.rejects(send);
  state.userId = 'another-seller';
  await assert.rejects(transfer.send(() => {}), error => !error.retryable && /sessão/.test(error.message));
  assert.equal(upload.starts, 1);
  assert.ok(state.sessionCalls >= 4);
  assert.ok(!JSON.stringify(state.logs).includes('test-token'));
});

test('expired session and forbidden/oversize responses require intervention, not blind retry', async () => {
  const noSession = fixture();
  noSession.state.token = null;
  await assert.rejects(noSession.createAttachmentTransfer(photo(), target).send(() => {}), error => !error.retryable);
  assert.equal(noSession.state.uploads.length, 0);
  for (const status of [400, 401, 403, 413, 415]) {
    const { createAttachmentTransfer, state } = fixture();
    const sent = createAttachmentTransfer(photo(), target).send(() => {});
    await tick();
    state.uploads[0].options.onError(httpError(status));
    await assert.rejects(sent, error => !error.retryable && error.stage === 'upload');
  }
});

test('409 reconciles only the same path and matching object, without overwriting or duplicating', async () => {
  const { createAttachmentTransfer, state } = fixture();
  const file = photo();
  state.info = { size: file.size, contentType: file.type };
  const transfer = createAttachmentTransfer(file, target);
  const sent = transfer.send(() => {});
  await tick();
  state.uploads[0].options.onError(httpError(409));
  const result = await sent;
  assert.equal(state.infoCalls[0].path, result.path);
  assert.equal(state.infoCalls[0].bucket, 'cadastros-temp-files');
  assert.equal(state.uploads.length, 1);
  assert.equal(await transfer.send(() => {}), result);

  const mismatch = fixture();
  mismatch.state.info = { size: 987, contentType: file.type };
  const mismatchedSend = mismatch.createAttachmentTransfer(file, target).send(() => {});
  await tick();
  mismatch.state.uploads[0].options.onError(httpError(409));
  await assert.rejects(mismatchedSend, error => !error.retryable && /não corresponde/.test(error.message));
});

test('an unconfirmed conflict remains a visible failure and can be checked again manually', async () => {
  const { createAttachmentTransfer, state } = fixture();
  const file = photo();
  state.infoError = new Error('storage temporarily unavailable');
  const transfer = createAttachmentTransfer(file, target);
  const sent = transfer.send(() => {});
  await tick();
  const upload = state.uploads[0];
  upload.options.onError(httpError(409));
  await assert.rejects(sent, error => error.retryable && /confirmar/.test(error.message));
  state.infoError = null;
  state.info = { size: file.size, contentType: file.type };
  const retry = transfer.send(() => {});
  await tick();
  upload.options.onError(httpError(409));
  assert.equal((await retry).path, state.infoCalls[0].path);
});

test('server JPEG normalization does not reject a matching image/jpg on reconciliation', async () => {
  const { createAttachmentTransfer, state } = fixture();
  const file = new File(['jpeg bytes'], 'photo.jpg', { type: 'image/jpg' });
  state.info = { size: file.size, contentType: 'image/jpeg' };
  const sent = createAttachmentTransfer(file, target).send(() => {});
  await tick();
  state.uploads[0].options.onError(httpError(409));
  assert.equal((await sent).size, file.size);
});

test('restored operation retains its path; separate selections of identical bytes remain independent', async () => {
  const { createAttachmentTransfer, state } = fixture();
  const first = createAttachmentTransfer(photo(), target);
  const retained = await first.read();
  const firstSend = first.send(() => {});
  await tick();
  state.uploads[0].options.onSuccess();
  const firstResult = await firstSend;
  const restored = Object.assign(new File([await retained.arrayBuffer()], retained.name, { type: retained.type }), {
    uploadOperationId: retained.uploadOperationId,
  });
  const secondSend = createAttachmentTransfer(restored, target).send(() => {});
  await tick();
  state.uploads[1].options.onSuccess();
  assert.equal((await secondSend).path, firstResult.path);
  const separateSend = createAttachmentTransfer(photo(), target).send(() => {});
  await tick();
  state.uploads[2].options.onSuccess();
  assert.notEqual((await separateSend).path, firstResult.path);
});

test('dispose aborts active transport, rejects pending callers and ignores late completion', async () => {
  const { createAttachmentTransfer, state } = fixture();
  const transfer = createAttachmentTransfer(photo(), target);
  const sent = transfer.send(() => {});
  await tick();
  const upload = state.uploads[0];
  transfer.dispose();
  transfer.dispose();
  await assert.rejects(sent, /cancelado/);
  assert.deepEqual(upload.aborts, [false]);
  upload.options.onSuccess();
  await assert.rejects(transfer.read(), /cancelado/);
  await assert.rejects(transfer.send(() => {}), /cancelado/);

  const unreadable = photo();
  unreadable.arrayBuffer = () => new Promise(() => {});
  const pending = createAttachmentTransfer(unreadable, target);
  const pendingRead = pending.read();
  pending.dispose();
  await assert.rejects(pendingRead, /cancelado/);
});

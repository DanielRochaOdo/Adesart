import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import { Upload, defaultOptions } from 'tus-js-client';
import ts from 'typescript';

const source = await readFile(new URL('./attachmentTransfer.ts', import.meta.url), 'utf8');
const validatorSource = await readFile(new URL('./uploadFile.ts', import.meta.url), 'utf8');
const target = { userId: 'http-test-user', prefix: 'local-verification' };

function metadata(header = '') {
  return Object.fromEntries(header.split(',').filter(Boolean).map(item => {
    const [key, value] = item.split(' ');
    return [key, Buffer.from(value, 'base64').toString()];
  }));
}

async function harness(t, handler) {
  const state = { requests: [], logs: [], sessions: 0, stored: new Map(), infoCalls: [] };
  const server = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const request = { method: req.method, path: req.url, headers: req.headers, body: Buffer.concat(chunks), metadata: metadata(req.headers['upload-metadata']) };
      state.requests.push(request);
      res.setHeader('Tus-Resumable', '1.0.0');
      handler(request, res, state);
    } catch (error) {
      res.statusCode = 500;
      res.end(String(error));
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  const supabase = {
    auth: { getSession: async () => {
      state.sessions++;
      return { data: { session: { access_token: 'integration-test-local-only', user: { id: target.userId } } }, error: null };
    } },
    storage: { from: bucket => ({ info: async path => {
      state.infoCalls.push({ bucket, path });
      return { data: state.stored.get(path) ?? null, error: state.stored.has(path) ? null : new Error('Not found on local server') };
    } }) },
  };
  // Protocol, HTTP stack, retries, offsets and callbacks use the real installed
  // tus-js-client. Only adapt Node's file reader, which accepts Buffer/Readable
  // rather than the browser File accepted by the production transport.
  class NodeFileUpload extends Upload {
    constructor(file, options) {
      super(file, {
        ...options,
        fileReader: {
          openFile: async (selected, chunkSize) => defaultOptions.fileReader.openFile(
            Buffer.from(await selected.arrayBuffer()), chunkSize,
          ),
        },
      });
    }
  }
  function evaluate(text, imports) {
    const module = { exports: {} };
    const output = ts.transpileModule(text.replace('import.meta.env.VITE_SUPABASE_URL', JSON.stringify(endpoint)), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText;
    runInNewContext(output, {
      module, exports: module.exports,
      require: name => { assert.ok(name in imports, `Unexpected import ${name}`); return imports[name]; },
      URL, File, crypto: webcrypto,
      console: { error: (...args) => state.logs.push(args), info: (...args) => state.logs.push(args) },
    });
    return module.exports;
  }
  const validation = evaluate(validatorSource, { '../lib/supabase': { supabase } });
  const api = evaluate(source, { '../lib/supabase': { supabase }, './uploadFile': validation, 'tus-js-client': { Upload: NodeFileUpload } });
  return { ...api, state };
}

test('real TUS: POST 503 waits for manual retry, reuses path/bytes and memoizes success', { timeout: 10000 }, async t => {
  const { createAttachmentTransfer, state } = await harness(t, (request, response, state) => {
    assert.equal(request.method, 'POST');
    assert.equal(request.path, '/storage/v1/upload/resumable');
    if (state.requests.length === 1) { response.statusCode = 503; response.end('Simulated unavailable storage'); return; }
    response.statusCode = 201;
    response.setHeader('Location', '/storage/v1/upload/resumable/one');
    response.setHeader('Upload-Offset', request.body.length);
    response.end();
  });
  const file = new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], 'local-photo.png', { type: 'image/png' });
  const transfer = createAttachmentTransfer(file, target);
  t.after(() => transfer.dispose());
  await assert.rejects(transfer.send(() => {}), error => error.stage === 'upload' && error.retryable);
  await new Promise(resolve => setTimeout(resolve, 75));
  assert.equal(state.requests.length, 1, 'no request until manual retry');
  const result = await transfer.send(() => {});
  assert.equal(state.requests.length, 2);
  assert.deepEqual(state.requests[0].body, Buffer.from(await file.arrayBuffer()));
  assert.deepEqual(state.requests[1].body, state.requests[0].body);
  assert.equal(state.requests[0].metadata.objectName, result.path);
  assert.equal(state.requests[1].metadata.objectName, result.path);
  for (const request of state.requests) {
    assert.equal(request.headers.authorization, 'Bearer integration-test-local-only');
    assert.equal(request.headers['x-upsert'], 'false');
    assert.equal(request.metadata.bucketName, 'cadastros-temp-files');
    assert.equal(request.metadata.contentType, file.type);
    assert.equal(request.headers['upload-length'], String(file.size));
  }
  assert.equal(state.sessions, 4, 'session checked per attempt and per HTTP request');
  assert.equal(await transfer.send(() => {}), result);
  assert.equal(state.requests.length, 2);
  assert.ok(!JSON.stringify(state.logs).includes('integration-test-local-only'));
});

test('real TUS: lost committed response reconciles 409 without a second object', { timeout: 10000 }, async t => {
  const { createAttachmentTransfer, state } = await harness(t, (request, response, state) => {
    assert.equal(request.method, 'POST');
    const path = request.metadata.objectName;
    if (!state.stored.has(path)) {
      state.stored.set(path, { size: request.body.length, contentType: request.metadata.contentType });
      response.destroy(); // Upload committed, but the Location response was lost.
      return;
    }
    response.statusCode = 409;
    response.end('Object already exists');
  });
  const transfer = createAttachmentTransfer(new File(['one local document'], 'document.pdf', { type: 'application/pdf' }), target);
  t.after(() => transfer.dispose());
  await assert.rejects(transfer.send(() => {}), error => error.retryable);
  assert.equal(state.stored.size, 1);
  const result = await transfer.send(() => {});
  assert.equal(state.stored.size, 1);
  assert.equal(state.requests.length, 2);
  assert.equal(state.infoCalls.length, 1);
  assert.equal(state.infoCalls[0].path, result.path);
  assert.equal(state.requests[0].metadata.objectName, result.path);
  assert.equal(state.requests[1].metadata.objectName, result.path);
});

test('real TUS: manual retry resumes HEAD offset after an interrupted PATCH', { timeout: 10000 }, async t => {
  const bytes = Buffer.alloc(1024 * 12, 42);
  let offset = 1024;
  let patches = 0;
  const { createAttachmentTransfer, state } = await harness(t, (request, response) => {
    if (request.method === 'POST') {
      response.statusCode = 201;
      response.setHeader('Location', '/storage/v1/upload/resumable/partial');
      response.setHeader('Upload-Offset', String(offset));
    } else if (request.method === 'HEAD') {
      response.statusCode = 200;
      response.setHeader('Upload-Length', String(bytes.length));
      response.setHeader('Upload-Offset', String(offset));
    } else if (request.method === 'PATCH') {
      patches++;
      if (patches === 1) { response.statusCode = 503; response.end('Patch failed'); return; }
      assert.equal(Number(request.headers['upload-offset']), offset);
      assert.deepEqual(request.body, bytes.subarray(offset));
      offset += request.body.length;
      response.statusCode = 204;
      response.setHeader('Upload-Offset', String(offset));
    } else { assert.fail(`Unexpected method ${request.method}`); }
    response.end();
  });
  const transfer = createAttachmentTransfer(new File([bytes], 'partial.pdf', { type: 'application/pdf' }), target);
  t.after(() => transfer.dispose());
  await assert.rejects(transfer.send(() => {}), error => error.retryable);
  assert.deepEqual(state.requests.map(req => req.method), ['POST', 'PATCH']);
  const result = await transfer.send(() => {});
  assert.equal(result.size, bytes.length);
  assert.equal(offset, bytes.length);
  assert.deepEqual(state.requests.map(req => req.method), ['POST', 'PATCH', 'HEAD', 'PATCH']);
});

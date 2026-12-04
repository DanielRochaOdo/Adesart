import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync(new URL('./attachmentUploadController.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const { AttachmentUploadController } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const file = new File(['photo-bytes'], 'foto.jpg', { type: 'image/jpeg' });
const uploaded = { nome: file.name, path: 'owner/operation/foto.jpg', mime: file.type, size: file.size };
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

function setup(overrides = {}) {
  let states = {};
  let sent = 0;
  let disposed = 0;
  const transfer = { read: async () => file, send: async (progress) => { sent++; progress(100); return uploaded; }, dispose: () => { disposed++; }, ...overrides };
  const controller = new AttachmentUploadController(() => transfer, (next) => { states = next; });
  return { controller, get states() { return states; }, get sent() { return sent; }, get disposed() { return disposed; } };
}

test('manual retry keeps the same selection after a network error', async () => {
  let attempts = 0;
  let committed;
  const context = setup({ send: async () => { if (++attempts === 1) throw new Error('network'); return uploaded; } });
  assert.equal(await context.controller.start('slot', file, { userId: 'owner', onUploaded: async (value, retained) => { committed = value; assert.equal(retained, file); } }), false);
  assert.equal(context.states.slot.canRetry, true);
  assert.match(context.states.slot.message, /preservado/);
  assert.equal(attempts, 1);
  assert.equal(await context.controller.retry('slot'), true);
  assert.equal(attempts, 2);
  assert.deepEqual(committed, uploaded);
});

test('failed cadastro association retries commit only, never the transfer', async () => {
  const context = setup();
  let commits = 0;
  const options = { userId: 'owner', onUploaded: async () => { if (++commits === 1) throw new Error('database unavailable'); } };
  assert.equal(await context.controller.start('slot', file, options), false);
  assert.match(context.states.slot.message, /sem reenviar/);
  assert.equal(await context.controller.retry('slot'), true);
  assert.equal(commits, 2);
  assert.equal(context.sent, 1);
});

test('repeated taps do not start concurrent transfers', async () => {
  const pending = deferred();
  let reads = 0;
  const context = setup({ read: async () => { reads++; await pending.promise; return file; } });
  const options = { userId: 'owner', onUploaded: async () => {} };
  const first = context.controller.start('slot', file, options);
  const second = context.controller.start('slot', file, options);
  const third = context.controller.retry('slot');
  pending.resolve();
  await Promise.all([first, second, third]);
  assert.equal(reads, 1);
  assert.equal(context.sent, 1);
});

test('unreadable photo requires reselection and cannot claim it is retained', async () => {
  const context = setup({ read: async () => { throw Object.assign(new Error('not readable'), { stage: 'read', retryable: false }); } });
  await context.controller.start('slot', file, { userId: 'owner', onUploaded: async () => assert.fail('must not commit') });
  assert.equal(context.states.slot.canRetry, false);
  assert.match(context.states.slot.message, /Selecione-o novamente/);
  assert.equal(await context.controller.retry('slot'), false);
  assert.equal(context.sent, 0);
});

test('restored attachment waits for manual retry', async () => {
  const context = setup();
  await context.controller.start('slot', file, { userId: 'owner', autoStart: false, onUploaded: async () => {} });
  assert.equal(context.states.slot.status, 'ready');
  assert.equal(context.sent, 0);
  await context.controller.retry('slot');
  assert.equal(context.sent, 1);
});

test('closing or removing an attachment prevents late completion callbacks', async () => {
  const pending = deferred();
  const context = setup({ read: async () => { await pending.promise; return file; } });
  const execution = context.controller.start('slot', file, { userId: 'owner', onUploaded: async () => assert.fail('must not commit removed attachment') });
  context.controller.clear('slot');
  pending.resolve();
  assert.equal(await execution, false);
  assert.equal(context.disposed, 1);
  assert.deepEqual(context.states, {});
});

test('unavailable disk cache is explicit; retained memory copy still supports retry', async () => {
  const context = setup({ send: async () => { throw new Error('offline'); } });
  await context.controller.start('slot', file, { userId: 'owner', onPrepared: async () => { throw new Error('QuotaExceededError'); }, onUploaded: async () => {} });
  assert.match(context.states.slot.warning, /apenas nesta tela/);
  assert.equal(context.states.slot.canRetry, true);
});

test('permanent permission errors show an actionable message instead of retry', async () => {
  const context = setup();
  await context.controller.start('slot', file, { userId: 'owner', onUploaded: async () => { throw { code: '42501', message: 'permission denied' }; } });
  assert.equal(context.states.slot.canRetry, false);
  assert.match(context.states.slot.message, /permissão/);
  assert.equal(await context.controller.retry('slot'), false);
  assert.equal(context.sent, 1);
});

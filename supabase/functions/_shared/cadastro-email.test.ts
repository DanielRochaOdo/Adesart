import { CadastroEmailError, emailContext, queueCadastroEmail } from './cadastro-email.ts';
import { optionalInternalEmail, internalEmailResult } from './internal-completion-email.ts';
import { welcomeEmail } from './welcome-email.ts';
import { handleCadastroEmail } from './cadastro-email-handler.ts';

function assert(value: unknown, message = 'Assertion failed'): asserts value { if (!value) throw new Error(message); }
const id = '00000000-0000-4000-8000-000000000001';
const requestId = '00000000-0000-4000-8000-000000000002';
const other = '00000000-0000-4000-8000-000000000003';
const cadastro = { id, nome: 'Titular Teste', vendedor_codigo: '0', contatos: [{ tipo: 'email', valor: 'cadastrado@example.test' }] };

function database(jobs: any[] = []) {
  const calls: any[] = [];
  let payload: any;
  let prior: any = null;
  const db = {
    from(table: string) {
      assert(table === 'contract_delivery_jobs', `Unexpected table ${table}`);
      const filters: any = {};
      const query: any = {
        select() { return query; }, eq(key: string, value: any) { filters[key] = value; return query; },
        abortSignal() { return query; },
        or() { return query; }, order() { return query; },
        limit() { calls.push({ table, filters }); return Promise.resolve({ data: jobs }); },
        maybeSingle() { calls.push({ table, filters }); return Promise.resolve({ data: prior }); },
        single() { return Promise.resolve({ data: { id: other, status: 'pending' } }); },
      };
      return query;
    },
    rpc(name: string, args: any) {
      assert(name === 'queue_cadastro_email');
      calls.push({ name, args }); payload = args.p_payload;
      return Promise.resolve({ data: other });
    },
  };
  return { db, calls, payload: () => payload, setPrior(value: any) { prior = value; } };
}

Deno.test('endpoint denies anonymous, inaccessible and incomplete cadastros before creating a delivery', async () => {
  for (const scenario of [
    { actor: null, row: null, status: 401 },
    { actor: { user: { id }, profile: { role: 'VENDEDOR' } }, row: null, status: 404 },
    { actor: { user: { id }, profile: { role: 'VENDEDOR' } }, row: { ...cadastro, status: 'incompleto' }, status: 409 },
  ]) {
    const fake = database();
    const query: any = { select() { return query; }, eq(key: string, value: string) { assert(key === 'id' && value === id); return query; }, maybeSingle() { return { data: scenario.row }; } };
    const deps: any = { createServiceClient: () => fake.db, requireInternalUser: () => scenario.actor,
      requestStorageClient: () => ({ from(table: string) { assert(table === 'cadastros'); return query; } }) };
    const response = await handleCadastroEmail(new Request('https://example.test/cadastro-email', {
      method: 'POST', body: JSON.stringify({ action: 'send', cadastroId: id, requestId, email: 'a@example.test', attachmentMode: 'none' }),
    }), deps);
    assert(response.status === scenario.status);
    assert(fake.calls.length === 0);
  }
});

Deno.test('manual email without attachments uses only email queue and never changes cadastro or ERP', async () => {
  const fake = database();
  const delivery = await queueCadastroEmail(fake.db, {}, id, cadastro, { requestId, email: 'Novo@example.test', attachmentMode: 'none' });
  assert(delivery.queued);
  assert(fake.payload().email === 'novo@example.test' && fake.payload().documentMode === 'none');
  assert(fake.payload().documents.length === 0 && fake.payload().manualDelivery);
  assert(cadastro.contatos[0].valor === 'cadastrado@example.test');
  assert(fake.calls.filter(c => c.name).length === 1);
  assert(fake.calls.every(c => !c.name || c.name === 'queue_cadastro_email'));
});

Deno.test('repeated request returns original delivery even if profile or original files no longer exist', async () => {
  const fake = database();
  const input = { requestId, email: 'novo@example.test', attachmentMode: 'none' as const };
  await queueCadastroEmail(fake.db, {}, id, cadastro, input);
  fake.setPrior({ id: other, operation_owner: id, payload: fake.payload() });
  const count = fake.calls.filter(c => c.name).length;
  await queueCadastroEmail(fake.db, {}, id, {}, { ...input });
  assert(fake.calls.filter(c => c.name).length === count);
  let failure: unknown;
  try { await queueCadastroEmail(fake.db, {}, id, cadastro, { ...input, email: 'outro@example.test' }); } catch (e) { failure = e; }
  assert(failure instanceof CadastroEmailError && failure.code === 'EMAIL_REQUEST_CONFLICT');
});

Deno.test('stored attachment must belong to this completed cadastro and a released delivery', async () => {
  for (const jobs of [[], [{ id: other, status: 'awaiting_erp', payload: { documentMode: 'uploaded', documents: [{ storagePath: 'internal-documents/test' }] } }]]) {
    const fake = database(jobs);
    let failure: unknown;
    try { await queueCadastroEmail(fake.db, {}, id, cadastro, { requestId, email: 'a@example.test', attachmentMode: 'stored', sourceJobId: other }); } catch (e) { failure = e; }
    assert(failure instanceof CadastroEmailError && failure.code === 'EMAIL_DOCUMENT_UNAVAILABLE');
    assert(!fake.calls.some(c => c.name));
  }
});

Deno.test('manual attachment keeps copied bytes and original filename', async () => {
  const fake = database();
  const bytes = new TextEncoder().encode('%PDF-1.4 contrato manual');
  const service = { ...fake.db, storage: { from(bucket: string) { assert(bucket === 'contracts'); return { upload(_path: string, copied: Uint8Array) { assert(copied.toString() === bytes.toString()); return { error: null }; } }; } } };
  const source = { storage: { from(bucket: string) { assert(bucket === 'cadastros-temp-files'); return { download(path: string) { assert(path === `${id}/email/contrato.pdf`); return { data: new Blob([bytes]) }; } }; } } };
  await queueCadastroEmail(service, source, id, cadastro, { requestId, email: 'a@example.test', attachmentMode: 'upload', documents: [{ path: `${id}/email/contrato.pdf`, name: 'Contrato assinado.pdf' }] });
  assert(fake.payload().documents.length === 1);
  assert(fake.payload().documents[0].fileName === 'Contrato assinado.pdf');
  assert(fake.payload().documents[0].storagePath.startsWith('internal-documents/'));
});

Deno.test('invalid document does not silently send an email without attachments', async () => {
  const fake = database();
  const source = { storage: { from() { return { download() { return { data: new Blob(['not a PDF']) }; } }; } } };
  let failure: unknown;
  try { await queueCadastroEmail(fake.db, source, id, cadastro, { requestId, email: 'a@example.test', attachmentMode: 'upload', documents: [{ path: `${id}/email/contrato.pdf`, name: 'Contrato.pdf' }] }); } catch (e) { failure = e; }
  assert(failure instanceof Error && failure.message.startsWith('EMAIL_DOCUMENT_INVALID'));
  assert(!fake.calls.some(c => c.name));
});

Deno.test('email errors are observable and do not propagate into the ERP transaction', async () => {
  let diagnostic: any;
  const db = { from(table: string) { assert(table === 'internal_completion_attempts'); return {
    update(value: any) { diagnostic = value; return { eq() { return { abortSignal() { return { error: null }; } }; } }; },
  }; } };
  for (const message of ['SMTP unavailable', 'EMAIL_DOCUMENT_SNAPSHOT_FAILED', 'COMPLETION_SNAPSHOT_CONFLICT']) {
    const result = await optionalInternalEmail(db, id, () => Promise.reject(new Error(message)));
    assert(result.jobId === null && result.failure?.queued === false && diagnostic.email_error === message);
  }
  const brokenDb = { from() { throw new Error('Database unavailable'); } };
  const result = await optionalInternalEmail(brokenDb, id, () => Promise.reject(new Error('Original email error')));
  assert(result.failure?.error === 'Original email error');
  assert((await internalEmailResult(brokenDb, id)).queued === false);
});

Deno.test('presentation chooses an existing email without requiring principal and omits attachment claims when none', () => {
  assert(emailContext(cadastro, []).suggestedEmail === 'cadastrado@example.test');
  assert(emailContext({ ...cadastro, contatos: [] }, []).suggestedEmail === '');
  const message = welcomeEmail({ nome: 'Titular', hasCoverageAttachments: false, internalCompletion: true, hasDocuments: false });
  assert(!message.text.includes('Seus documentos anexados') && !message.html.includes('Seus documentos estão'));
  assert(message.text.includes('concluída com sucesso'));
});

Deno.test('a stalled email preparation is aborted and releases the main flow at its explicit deadline', async () => {
  let aborted = false;
  const db = { from() { return { update() { return { eq() { return { abortSignal() { return { error: null }; } }; } }; } }; } };
  const result = await optionalInternalEmail(db, id, signal => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => { aborted = true; reject(signal.reason); });
  }), 5);
  assert(aborted && result.failure?.error === 'INTERNAL_EMAIL_PREPARATION_TIMEOUT');
});

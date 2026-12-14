import { beginInternalCompletion, completionAttemptResponse, CompletionAttemptError } from './internal-completion-attempt.ts';
import completionErrors from '../../../contracts/business-rules/completion-error.cases.json' with { type: 'json' };

function assert(value: unknown, message = 'Assertion failed'): asserts value { if (!value) throw new Error(message); }

Deno.test('canonical conflicts keep reference and never start a second send', async () => {
  for (const code of ['COMPLETION_IN_PROGRESS','COMPLETION_RESULT_UNCERTAIN','COMPLETION_ERP_CONFIRMED','COMPLETION_LEGACY_REVIEW_REQUIRED']) {
    const calls: string[] = [];
    const db = { rpc(name: string) { calls.push(name); return { data: { code, attemptId: 'test-id' }, error: null }; } };
    let failure: unknown;
    try { await beginInternalCompletion(db, 'adesao:test', 'owner', {}); } catch (e) { failure = e; }
    assert(failure instanceof CompletionAttemptError);
    const response = completionAttemptResponse(failure)!;
    assert(response.status === 409);
    const body = await response.json();
    assert(body.code === code && body.completionAttemptId === 'test-id');
    assert(calls.length === 1 && calls[0] === 'begin_internal_completion_attempt');
  }
});

Deno.test('failure before POST closes preparation; failure after POST keeps uncertain state', async () => {
  for (const sent of [false, true]) {
    const calls: { name: string; args: any }[] = [];
    const db = { rpc(name: string, args: any) {
      calls.push({ name, args });
      return { data: name === 'begin_internal_completion_attempt' ? { action: 'acquired', attemptId: 'test-id', revision: 1 } : null, error: null };
    } };
    const { attempt } = await beginInternalCompletion(db, 'adesao:test', 'owner', {});
    if (sent) await attempt!.sending();
    const failure = await attempt!.failure(new Error('timeout-test'));
    assert(calls.at(-1)!.args.p_state === (sent ? 'uncertain' : 'not_sent'));
    assert(sent ? failure?.code === 'COMPLETION_RESULT_UNCERTAIN' : failure === null);
  }
});

Deno.test('ERP success followed by persistence failure stays visibly confirmed in ERP', async () => {
  const db = { rpc(name: string, args: any) {
    if (args.p_state === 'erp_confirmed') return { error: { message: 'database unavailable' } };
    return { data: name === 'begin_internal_completion_attempt' ? { action: 'acquired', attemptId: 'test-id' } : null, error: null };
  } };
  const { attempt } = await beginInternalCompletion(db, 'adesao:test', 'owner', {});
  await attempt!.sending();
  let original: unknown;
  try { await attempt!.outcome('erp_confirmed', { success: true }); } catch (error) { original = error; }
  assert(original instanceof Error && original.message.includes('database unavailable'));
  assert((await attempt!.failure(original))?.code === 'COMPLETION_ERP_CONFIRMED');
});

Deno.test('confirmed replay preserves the canonical response without another reservation', async () => {
  const original = { success: true, data: { dados: { codigo: 42 } }, welcomeDelivery: { status: 'sent', queued: true } };
  const result = await beginInternalCompletion({ rpc() { return { data: { action: 'replay', response: original }, error: null }; } }, 'adesao:test', 'owner', { titularEmail: 'different@example.test' });
  assert(!result.attempt && result.replay?.data === original.data && result.replay?.reused === true);
});

Deno.test('legacy and uncertain diagnostics reach every client without changing the send decision', async () => {
  for (const scenario of completionErrors.filter(item => 'previousError' in item)) {
    const diagnostic = scenario as { code: string; error: string; previousError: string; completionJobId?: string; completionAttemptId?: string };
    let calls = 0;
    const db = { rpc() { calls++; return { data: {
      code: diagnostic.code, previousError: diagnostic.previousError,
      jobId: diagnostic.completionJobId, attemptId: diagnostic.completionAttemptId,
    }, error: null }; } };
    let failure: unknown;
    try { await beginInternalCompletion(db, 'adesao:test', 'owner', {}); } catch (error) { failure = error; }
    assert(failure instanceof CompletionAttemptError);
    const response = completionAttemptResponse(failure)!;
    const body = await response.json();
    assert(response.status === 409 && calls === 1);
    assert(body.error === diagnostic.error);
    assert(body.previousError === diagnostic.previousError);
    assert(body.completionJobId === diagnostic.completionJobId);
    assert(body.completionAttemptId === diagnostic.completionAttemptId);
    assert(body.erpCommitted === false);
  }
});

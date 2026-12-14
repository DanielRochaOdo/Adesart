import { jsonResponse } from './public-flow.ts';

const messages: Record<string, string> = {
  COMPLETION_IN_PROGRESS: 'Esta adesão já está sendo processada. Aguarde a conclusão antes de tentar novamente.',
  COMPLETION_RESULT_UNCERTAIN: 'O resultado da tentativa anterior precisa ser verificado no ERP. Não reenvie a adesão; informe a referência ao suporte.',
  COMPLETION_LEGACY_REVIEW_REQUIRED: 'Existe uma tentativa anterior sem confirmação suficiente. O suporte precisa verificar o resultado no ERP antes de liberar uma nova tentativa.',
  COMPLETION_ERP_CONFIRMED: 'O ERP confirmou a operação, mas a conclusão no sistema ainda precisa de verificação. Não reenvie a adesão; informe a referência ao suporte.',
  COMPLETION_OWNER_CONFLICT: 'Esta operação pertence a outro responsável. Solicite a verificação ao suporte.',
  COMPLETION_ATTEMPT_EXPIRED: 'A preparação desta tentativa expirou antes do envio. Confira os dados e confirme novamente.',
  COMPLETION_SNAPSHOT_CONFLICT: 'Os dados foram alterados durante a preparação. Confira os dados e confirme novamente.',
  COMPLETION_DELIVERY_ALREADY_RELEASED: 'O envio de e-mail desta operação já foi liberado. Não reenvie a adesão; solicite a verificação ao suporte.',
};

export class CompletionAttemptError extends Error {
  public jobId?: string;
  public previousError?: string;

  constructor(public code: string, public attemptId?: string, public changedFields?: string[], context?: { jobId?: string; previousError?: string }) {
    const previousError = typeof context?.previousError === 'string'
      ? context.previousError.trim().replace(/\s+/g, ' ').slice(0, 1000) : '';
    const guidance = messages[code] || 'Não foi possível confirmar o controle desta operação. Informe a referência ao suporte.';
    // Include the legacy reference in the canonical message as well: existing
    // Web/Android/iOS releases already display it without requiring an update.
    super(`${previousError ? `Motivo registrado na tentativa anterior: ${previousError}\n` : ''}${guidance}${context?.jobId && !attemptId ? ` Referência: ${context.jobId}.` : ''}`);
    this.jobId = context?.jobId;
    this.previousError = previousError || undefined;
  }
}

export function completionAttemptResponse(error: unknown): Response | null {
  if (!(error instanceof CompletionAttemptError)) return null;
  return jsonResponse({ error: error.message, code: error.code, completionAttemptId: error.attemptId,
    completionJobId: error.jobId, previousError: error.previousError,
    changedFields: error.changedFields, erpCommitted: error.code === 'COMPLETION_ERP_CONFIRMED' }, 409);
}

async function rpc(db: any, name: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(name, args);
  if (error) {
    console.error('[internal-completion-attempt]', { rpc: name, attemptId: args.p_attempt, code: error.code, message: error.message });
    if (messages[error.message]) throw new CompletionAttemptError(error.message, args.p_attempt as string);
    throw new Error(`COMPLETION_STATE_PERSISTENCE_FAILED:${name}:${error.message}`, { cause: error });
  }
  return data;
}

export class InternalCompletionAttempt {
  private sent = false;
  private erpConfirmed = false;
  private erpResponse: unknown = null;
  constructor(private db: any, public id: string) {}

  async sending() {
    // Persist before the POST. A lost RPC reply cannot authorize another sender.
    await rpc(this.db, 'mark_internal_completion_sending', { p_attempt: this.id });
    this.sent = true;
  }

  async outcome(state: 'uncertain' | 'erp_confirmed' | 'confirmed', response: unknown, error?: string) {
    // Set before persistence: failure to store an ERP confirmation is still not a rejection.
    if (state === 'erp_confirmed') this.erpConfirmed = true;
    if (response != null) this.erpResponse = response;
    await rpc(this.db, 'record_internal_completion_outcome', {
      p_attempt: this.id, p_state: state, p_response: response, p_error: error || null,
    });
  }

  async failure(error: unknown): Promise<CompletionAttemptError | null> {
    const message = error instanceof Error ? error.message : String(error);
    try {
      if (this.sent) await this.outcome(this.erpConfirmed ? 'erp_confirmed' : 'uncertain', this.erpResponse, message);
      else await rpc(this.db, 'record_internal_completion_outcome', {
        p_attempt: this.id, p_state: 'not_sent', p_response: null, p_error: message,
      });
    } catch (persistenceError) {
      // Keep both causes visible. The database guard remains closed on an unconfirmed write.
      console.error('[internal-completion-attempt] failure recording outcome', { attemptId: this.id, original: message, persistenceError });
    }
    return this.sent
      ? new CompletionAttemptError(this.erpConfirmed ? 'COMPLETION_ERP_CONFIRMED' : 'COMPLETION_RESULT_UNCERTAIN', this.id)
      : null;
  }

  async closePreparation() {
    if (this.sent) return;
    await rpc(this.db, 'record_internal_completion_outcome', {
      p_attempt: this.id, p_state: 'not_sent', p_response: null, p_error: 'PREPARATION_FINISHED_WITHOUT_SEND',
    });
  }
}

export async function beginInternalCompletion(db: any, key: string, owner: string, request: unknown): Promise<{
  attempt?: InternalCompletionAttempt; replay?: Record<string, unknown>;
}> {
  const result = await rpc(db, 'begin_internal_completion_attempt', { p_key: key, p_owner: owner, p_request: request });
  if (result?.code) {
    console.warn('[internal-completion-attempt] blocked', {
      code: result.code, attemptId: result.attemptId, jobId: result.jobId,
    });
    throw new CompletionAttemptError(result.code, result.attemptId, result.changedFields, {
      jobId: result.jobId, previousError: result.previousError,
    });
  }
  if (result?.action === 'replay' && result.response?.success === true) {
    return { replay: { ...result.response, idempotent: true, reused: true } };
  }
  if (result?.action !== 'acquired' || !result.attemptId) throw new Error('COMPLETION_INVALID_STATE_RESPONSE');
  console.info('[internal-completion-attempt] acquired', {
    attemptId: result.attemptId, revision: result.revision, changedFields: result.changedFields,
  });
  return { attempt: new InternalCompletionAttempt(db, result.attemptId) };
}

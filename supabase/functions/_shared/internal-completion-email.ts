import { sha256, stableStringify } from "./public-flow.ts";
import { snapshotEmailDocuments, type UploadedEmailDocument } from './internal-email-documents.ts';
import { CompletionAttemptError } from './internal-completion-attempt.ts';

export function requireHolderEmail(value: unknown): string {
  const email = String(value ?? "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) {
    throw new Error("Informe um e-mail valido do titular antes de concluir.");
  }
  return email;
}

export function resolveInternalHolderEmail(body: any): { email: string; source: string } {
  if (String(body?.titularEmail ?? '').trim() === '') return { email: '', source: 'not_provided' };
  if (body?.titularEmailConfirmed !== true) {
    throw new Error('Confirme o e-mail do titular na janela de confirmacao antes de concluir. Se essa janela nao aparecer, atualize o aplicativo ou a pagina.');
  }
  return { email: requireHolderEmail(body.titularEmail), source: 'explicit_confirmation' };
}

export async function internalEmailSeller(supabase: any, sellerCode: number) {
  if (!Number.isInteger(sellerCode) || sellerCode < 0) throw new Error('INTERNAL_EMAIL_SELLER_CODE_INVALID');
  // The canonical cadastro payload uses zero for an operation with no assigned seller.
  // Do not substitute the operator or adesionista for the commercial seller.
  if (sellerCode === 0) return { name: null, telefone: null };
  const { data: seller, error } = await supabase.from("profiles")
    .select("name,telefone").eq("external_id", String(sellerCode)).eq("role", "VENDEDOR").single();
  if (error || !seller?.name?.trim()) throw new Error(`INTERNAL_EMAIL_SELLER_UNAVAILABLE:${error?.message || sellerCode}`);
  return seller;
}

export async function prepareInternalEmail(supabase: any, input: {
  key: string; owner: string; kind: "adesao" | "inclusao_dependente";
  email: string; holderName: string; companyCode: number; sellerCode: number;
  participants: any[]; holderCpf: string; emailSource?: string;
  documents: UploadedEmailDocument[]; sourceClient: any;
  attemptId?: string;
}) {
  if (!input.email.trim()) {
    const { data, error } = input.attemptId
      ? await supabase.rpc('prepare_internal_attempt_email', { p_attempt: input.attemptId, p_payload: { internalCompletion: true, emailSkipped: true } })
      : await supabase.rpc('skip_internal_completion_email', { p_key: input.key, p_owner: input.owner });
    if (error) {
      if (input.attemptId && error.message.startsWith('COMPLETION_')) throw new CompletionAttemptError(error.message, input.attemptId);
      throw new Error(`INTERNAL_EMAIL_SKIP_FAILED:${error.message}`);
    }
    return String(data);
  }
  if (!input.key || !input.holderName.trim() || !input.companyCode || !input.participants.length || input.participants.some(p => !String(p.nome || "").trim() || !Number.isInteger(Number(p.plano)) || Number(p.plano) <= 0)) {
    throw new Error("INTERNAL_EMAIL_SNAPSHOT_INCOMPLETE");
  }
  const seller = await internalEmailSeller(supabase, input.sellerCode);
  const documents = await snapshotEmailDocuments(supabase, input.sourceClient, input.key, input.documents);
  const snapshot = {
    kind: input.kind, email: requireHolderEmail(input.email), nome: input.holderName.trim(),
    companyCode: input.companyCode, vendedorNome: seller.name, vendedorTelefone: seller.telefone,
    operatorId: input.owner, documents, documentMode: 'uploaded', emailSource: input.emailSource || 'seller_input',
    participants: input.participants.map((p: any) => ({ nome: String(p.nome || ""), plano: Number(p.plano) })),
  };
  const snapshotHash = await sha256(stableStringify(snapshot));
  const payload = { ...snapshot, snapshotHash, internalCompletion: true, coverageFiles: [] };
  const { data, error: reserveError } = input.attemptId
    ? await supabase.rpc('prepare_internal_attempt_email', { p_attempt: input.attemptId, p_payload: payload })
    : await supabase.rpc("prepare_internal_completion_email", {
    p_key: input.key, p_owner: input.owner,
    p_payload: payload,
  });
  if (reserveError) {
    if (input.attemptId && reserveError.message.startsWith('COMPLETION_')) throw new CompletionAttemptError(reserveError.message, input.attemptId);
    throw new Error(`INTERNAL_EMAIL_PREPARE_FAILED:${reserveError.message}`);
  }
  return String(data);
}

export async function internalEmailResult(supabase: any, jobId: string) {
  try {
    const { data, error } = await supabase.from("contract_delivery_jobs").select("id,status,last_error")
      .eq("id", jobId).abortSignal(AbortSignal.timeout(3000)).single();
    if (!error && data?.status === 'skipped') return { queued: false, jobId, status: 'skipped', reason: 'email_not_provided' };
    if (error || !data || ["awaiting_erp", "failed"].includes(data.status)) {
      const detail = error?.message || data?.last_error || "Confirmacao da fila pendente; verificar registro de conclusao do ERP.";
      console.error("[internal-completion-email]", { jobId, detail });
      return { queued: false, jobId, status: data?.status || 'unavailable', error: detail };
    }
    return { queued: true, jobId, status: data.status };
  } catch (error) {
    return { ...emailPreparationFailure(error, jobId), status: 'unavailable', jobId };
  }
}

export function emailPreparationFailure(error: unknown, reference: string) {
  const detail = error instanceof Error ? error.message : String(error);
  console.error('[internal-completion-email] delivery unavailable', { reference, detail });
  return { queued: false, status: 'failed', reference, error: detail };
}

// The independent ERP lease still has to be acquired after this step. A failed
// email snapshot never authorizes an expired or uncertain ERP attempt to send.
export async function optionalInternalEmail(supabase: any, attemptId: string, prepare: (signal: AbortSignal) => Promise<string>, timeoutMs = 20_000) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const error = new Error('INTERNAL_EMAIL_PREPARATION_TIMEOUT');
        controller.abort(error); reject(error);
      }, timeoutMs);
    });
    return { jobId: await Promise.race([prepare(controller.signal), deadline]), failure: null };
  } catch (error) {
    const failure = emailPreparationFailure(error, attemptId);
    try {
      const { error: recordError } = await supabase.from('internal_completion_attempts')
        .update({ email_error: failure.error.slice(0, 2000) }).eq('id', attemptId).abortSignal(AbortSignal.timeout(3000));
      if (recordError) throw recordError;
    } catch (recordError) {
      console.error('[internal-completion-email] could not persist preparation error', { attemptId, recordError, originalError: failure.error });
    }
    return { jobId: null, failure };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export async function recordEmailErpFailure(supabase: any, jobId: string, reason: string) {
  const { error } = await supabase.from("contract_delivery_jobs").update({
    last_error: `ERP_NOT_CONFIRMED:${reason}`.slice(0, 1000), updated_at: new Date().toISOString(),
  }).eq("id", jobId).eq("status", "awaiting_erp");
  if (error) console.error("[internal-completion-email] failed to record ERP failure", { jobId, error });
}

export async function existingInternalEmailResult(supabase: any, key: string) {
  try {
    const { data, error } = await supabase.from("contract_delivery_jobs").select("id").eq("operation_key", key).abortSignal(AbortSignal.timeout(3000)).maybeSingle();
    if (error) return { queued: false, jobId: key, error: error.message };
    if (data) return internalEmailResult(supabase, data.id);
    return { queued: false, status: 'unavailable', reference: key, error: 'Nenhum envio de e-mail registrado.' };
  } catch (error) { return emailPreparationFailure(error, key); }
}

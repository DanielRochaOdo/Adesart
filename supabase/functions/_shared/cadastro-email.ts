import { requireHolderEmail, internalEmailSeller, internalEmailResult } from './internal-completion-email.ts';
import { snapshotEmailDocuments, type UploadedEmailDocument } from './internal-email-documents.ts';
import { sha256, stableStringify } from './public-flow.ts';

export const emailUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export class CadastroEmailError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}

export async function cadastroEmailHistory(db: any, cadastro: any): Promise<any[]> {
  const { data, error } = await db.from('contract_delivery_jobs').select('*').eq('channel', 'email')
    .or(`cadastro_id.eq.${cadastro.id},operation_key.eq.adesao:${cadastro.id},operation_key.like.dependentes:%:${cadastro.id}`)
    .order('created_at', { ascending: false }).limit(20);
  if (error) throw error;
  const jobs = data || [];
  if (cadastro.link_pendencia_id) {
    const { data: pending, error: pendingError } = await db.from('link_pendencias').select('contract_session_id').eq('id', cadastro.link_pendencia_id).single();
    if (pendingError) throw pendingError;
    if (pending.contract_session_id) {
      const { data: linked, error: linkedError } = await db.from('contract_delivery_jobs').select('*')
        .eq('contract_session_id', pending.contract_session_id).eq('channel', 'email');
      if (linkedError) throw linkedError;
      jobs.push(...(linked || []));
    }
  }
  return jobs.sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)));
}

export function emailContext(cadastro: any, jobs: any[]) {
  const contacts = Array.isArray(cadastro.contatos) ? cadastro.contatos : [];
  const contact = contacts.find((c: any) => c.tipo === 'email' && c.principal && c.valor)
    || contacts.find((c: any) => c.tipo === 'email' && c.valor);
  const source = jobs.find(job => !['awaiting_erp', 'skipped'].includes(job.status) &&
    ((job.payload?.documentMode === 'uploaded' && job.payload.documents?.length)
    || ((job.payload?.documentMode === 'public_contract' || !job.payload?.internalCompletion) && job.payload?.storagePath && job.payload?.pdfHash)));
  return {
    preparationError: cadastro.erp_response?.welcomeDelivery?.error || null,
    suggestedEmail: jobs.find(job => job.payload?.email)?.payload.email || contact?.valor || '',
    sourceJobId: source?.id || null,
    documents: source?.payload.documentMode === 'uploaded'
      ? source.payload.documents.map((d: any) => d.fileName)
      : source ? [source.payload.fileName || 'Contrato.pdf'] : [],
    history: jobs.slice(0, 10).map(job => ({ id: job.id, email: job.payload?.email || '', status: job.status,
      createdAt: job.created_at, sentAt: job.sent_at, error: job.last_error || null })),
  };
}

export type EmailSendInput = {
  requestId: string; email: string; attachmentMode: 'none' | 'stored' | 'upload';
  sourceJobId?: string; documents?: UploadedEmailDocument[];
};

export async function queueCadastroEmail(db: any, sourceClient: any, actor: string, cadastro: any, input: EmailSendInput) {
  if (!emailUuid(input.requestId)) throw new CadastroEmailError('EMAIL_REQUEST_INVALID', 'Identificador do envio inválido.');
  let email: string;
  try { email = requireHolderEmail(input.email); }
  catch { throw new CadastroEmailError('EMAIL_INVALID', 'Informe um e-mail válido.'); }
  if (!['none', 'stored', 'upload'].includes(input.attachmentMode)) throw new CadastroEmailError('EMAIL_ATTACHMENT_MODE_REQUIRED', 'Escolha como enviar os anexos.');
  if (input.attachmentMode === 'stored' && !emailUuid(input.sourceJobId)) throw new CadastroEmailError('EMAIL_DOCUMENT_SOURCE_REQUIRED', 'Selecione os documentos disponíveis.');
  if (input.attachmentMode === 'upload' && (!Array.isArray(input.documents) || !input.documents.length || input.documents.length > 10)) {
    throw new CadastroEmailError('EMAIL_DOCUMENT_REQUIRED', 'Anexe o contrato ou escolha enviar sem anexos.');
  }
  // Fingerprint the explicit intent, before reading mutable profiles or copying files.
  const intent = { email, attachmentMode: input.attachmentMode,
    sourceJobId: input.attachmentMode === 'stored' ? input.sourceJobId : null,
    documents: input.attachmentMode === 'upload' ? input.documents : [] };
  const snapshotHash = await sha256(stableStringify(intent));
  const operation = `cadastro-email:${cadastro.id}:${input.requestId}`;
  const { data: prior, error: priorError } = await db.from('contract_delivery_jobs')
    .select('id,operation_owner,payload').eq('operation_key', operation).maybeSingle();
  if (priorError) throw priorError;
  if (prior) {
    if (prior.operation_owner !== actor || prior.payload.snapshotHash !== snapshotHash) {
      throw new CadastroEmailError('EMAIL_REQUEST_CONFLICT', 'Esta solicitação já foi usada com outros dados. Atualize a janela.', 409);
    }
    return internalEmailResult(db, prior.id);
  }
  const jobs = await cadastroEmailHistory(db, cadastro);
  const source = input.attachmentMode === 'stored'
    ? jobs.find(job => job.id === input.sourceJobId && !['awaiting_erp', 'skipped'].includes(job.status)) : null;
  let attachments: Record<string, unknown>;
  if (input.attachmentMode === 'none') attachments = { documentMode: 'none', documents: [] };
  else if (input.attachmentMode === 'upload') attachments = { documentMode: 'uploaded',
    documents: await snapshotEmailDocuments(db, sourceClient, operation, input.documents!) };
  else if (source?.payload.documentMode === 'uploaded' && source.payload.documents?.length) {
    attachments = { documentMode: 'uploaded', documents: source.payload.documents };
  } else if (source && (source.payload.documentMode === 'public_contract' || !source.payload.internalCompletion) && source.payload.storagePath && source.payload.pdfHash) {
    attachments = { documentMode: 'public_contract', storagePath: source.payload.storagePath,
      pdfHash: source.payload.pdfHash, fileName: source.payload.fileName };
  } else throw new CadastroEmailError('EMAIL_DOCUMENT_UNAVAILABLE', 'Documento indisponível. Anexe o contrato ou escolha enviar sem anexos.');

  const original = jobs.find(job => job.payload?.nome && !['awaiting_erp', 'skipped'].includes(job.status))?.payload;
  const seller = original ? { name: original.vendedorNome, telefone: original.vendedorTelefone }
    : await internalEmailSeller(db, Number(cadastro.vendedor_codigo || 0));
  const nome = original?.nome || cadastro.responsavel_financeiro_nome || cadastro.nome;
  if (!nome) throw new CadastroEmailError('EMAIL_HOLDER_MISSING', 'O cadastro não possui o nome do titular para o envio.');
  const payload = { ...attachments, internalCompletion: true, manualDelivery: true, email, nome,
    vendedorNome: seller.name, vendedorTelefone: seller.telefone, snapshotHash,
    emailSource: 'cadastradas_explicit_confirmation', sourceJobId: source?.id || null,
    requestedBy: actor, attachmentMode: input.attachmentMode, coverageFiles: [] };
  const { data: jobId, error } = await db.rpc('queue_cadastro_email', {
    p_cadastro: cadastro.id, p_actor: actor, p_request: input.requestId, p_payload: payload,
  });
  if (error) throw error;
  return internalEmailResult(db, jobId);
}

import { welcomeDeliveryMessage } from "./holderEmail.ts";
type AttachmentConfirmation = { queued?: boolean; already_processed?: boolean };

export interface CadastroErpResponse {
  welcomeDelivery?: { queued?: boolean; status?: string; jobId?: string; error?: string } | null;
  canonicalSync?: { ok?: boolean; cadastro_id?: string; error?: string } | null;
  idempotent?: boolean;
  reused?: boolean;
  repairedAttachments?: boolean;
  attachmentQueue?: AttachmentConfirmation | null;
  attachmentQueues?: AttachmentConfirmation[];
}

// Apresentacao da resposta canonica; nenhuma consulta por CPF ou escrita de conclusao.
export function cadastroSendResult(
  cadastroId: string,
  response: CadastroErpResponse,
  hasAttachment: boolean,
) {
  const sync = response.canonicalSync;
  const persisted = sync != null
    ? sync.ok === true && sync.cadastro_id === cadastroId
    : response.idempotent === true && (response.reused === true || response.repairedAttachments === true);
  const confirmed = (queue: AttachmentConfirmation | null | undefined) =>
    queue?.queued === true || queue?.already_processed === true;
  const attachmentQueued = response.attachmentQueues?.length
    ? response.attachmentQueues.every(confirmed)
    : confirmed(response.attachmentQueue);
  let message: string;
  if (!persisted) {
    message = `O ERP confirmou a adesao, mas a persistencia do cadastro nao foi confirmada. Nao reenvie a adesao. Solicite a verificacao do cadastro ${cadastroId} ao suporte.`;
    if (sync?.error) message += ` Detalhe: ${sync.error}`;
  } else if (hasAttachment && !attachmentQueued) {
    message = `Cadastro enviado ao ERP. O enfileiramento do documento nao foi confirmado. Consulte a fila de anexos para o cadastro ${cadastroId}. Nao reenvie a adesao.`;
  } else {
    message = hasAttachment
      ? 'Cadastro enviado com sucesso ao ERP. Documento enfileirado para sincronizacao.'
      : 'Cadastro enviado com sucesso ao ERP.';
  }
  const emailMessage = welcomeDeliveryMessage(response.welcomeDelivery);
  if (emailMessage) message += ` ${emailMessage}`;
  return { persisted, attachmentQueued, message, complete: persisted && (!hasAttachment || attachmentQueued) && (response.welcomeDelivery?.status === 'skipped' || response.welcomeDelivery?.queued !== false) };
}

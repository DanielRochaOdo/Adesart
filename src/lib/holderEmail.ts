export const validHolderEmail = (value: string) => value.trim().length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value.trim());
export function principalHolderEmail(contacts: Array<{ tipo: string; valor: string; principal?: boolean }> = []) {
  return contacts.find(contact => contact.tipo === 'email' && contact.principal)?.valor || '';
}
export function welcomeDeliveryMessage(delivery?: { queued?: boolean; status?: string; jobId?: string; reference?: string; error?: string } | null) {
  if (!delivery) return '';
  if (delivery.status === 'skipped') return 'Adesão concluída sem envio de e-mail: endereço não informado. Você pode enviá-lo depois na aba Cadastradas.';
  if (!delivery.queued) return 'Adesao concluida. Houve uma falha no envio do e-mail. Voce pode envia-lo depois na aba Cadastradas. Nao reenvie o cadastro.';
  return delivery.status === 'sent' ? 'E-mail enviado ao titular.' : 'E-mail do titular enfileirado para envio.';
}

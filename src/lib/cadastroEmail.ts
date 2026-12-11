import { supabase } from './supabase';

export interface CadastroEmailContext {
  preparationError: string | null;
  suggestedEmail: string;
  sourceJobId: string | null;
  documents: string[];
  history: Array<{ id: string; email: string; status: string; createdAt: string; sentAt: string | null; error: string | null }>;
}
export interface CadastroEmailSend {
  delivery: { queued: boolean; jobId?: string; status?: string };
  message: string;
}
export async function cadastroEmailRequest<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('cadastro-email', { body });
  if (error) {
    let detail: { error?: string; reference?: string } | null = null;
    if (error.context instanceof Response) {
      try { detail = await error.context.json(); }
      catch (parseError) { console.error('[cadastro-email] resposta invalida', parseError); }
    }
    throw new Error(detail?.error
      ? `${detail.error}${detail.reference ? ` Referência: ${detail.reference}.` : ''}`
      : 'Não foi possível confirmar a solicitação. Atualize a situação dos envios ou tente novamente nesta janela. A adesão permanece concluída.');
  }
  return data as T;
}

export const cadastroEmailStatus: Record<string, string> = {
  sent: 'Enviado', pending: 'Na fila', processing: 'Enviando', retry: 'Nova tentativa automática agendada',
  failed: 'Falha no envio', skipped: 'Não solicitado', awaiting_erp: 'Não liberado para envio',
};

import { corsHeaders, createServiceClient, jsonResponse, requireInternalUser } from './public-flow.ts';
import { requestStorageClient } from './internal-email-documents.ts';
import { CadastroEmailError, cadastroEmailHistory, emailContext, emailUuid, queueCadastroEmail } from './cadastro-email.ts';

// This endpoint only reads completed cadastros and creates email deliveries. No ERP call or cadastro PATCH.
export async function handleCadastroEmail(req: Request, dependencies = { createServiceClient, requireInternalUser, requestStorageClient }) {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Método não permitido' }, 405);
  const reference = crypto.randomUUID();
  try {
    const db = dependencies.createServiceClient();
    const actor = await dependencies.requireInternalUser(req, db);
    if (!actor) return jsonResponse({ error: 'Autenticação obrigatória' }, 401);
    let body;
    try { body = await req.json(); }
    catch { throw new CadastroEmailError('EMAIL_REQUEST_INVALID', 'Solicitação de e-mail inválida.'); }
    if (!body || !emailUuid(body.cadastroId) || !['status', 'send'].includes(body.action)) {
      return jsonResponse({ error: 'Solicitação de e-mail inválida' }, 400);
    }
    // Reuse canonical row-level access for all roles (seller, supervisor, manager, admin).
    const source = dependencies.requestStorageClient(req);
    const { data: cadastro, error } = await source.from('cadastros').select('*').eq('id', body.cadastroId).maybeSingle();
    if (error) throw error;
    if (!cadastro) return jsonResponse({ error: 'Cadastro não encontrado ou sem permissão.' }, 404);
    if (cadastro.status !== 'enviado') return jsonResponse({ error: 'O envio está disponível somente para adesões concluídas.' }, 409);
    if (body.action === 'status') {
      return jsonResponse(emailContext(cadastro, await cadastroEmailHistory(db, cadastro)));
    }
    const delivery = await queueCadastroEmail(db, source, actor.user.id, cadastro, body);
    return jsonResponse({ delivery, message: delivery.queued
      ? delivery.status === 'sent' ? 'Este envio já foi realizado. A adesão permanece concluída.'
        : 'E-mail na fila de envio. Você pode acompanhar a situação nesta janela. A adesão permanece concluída.'
      : 'Não foi possível confirmar o envio do e-mail. Atualize a situação antes de tentar novamente. A adesão permanece concluída.' });
  } catch (error) {
    console.error('[cadastro-email]', { reference, error });
    if (error instanceof CadastroEmailError) return jsonResponse({ error: error.message, code: error.code, reference }, error.status);
    return jsonResponse({ error: 'Não foi possível preparar o e-mail. Confira os anexos ou tente novamente. A adesão permanece concluída.',
      code: 'EMAIL_PREPARATION_FAILED', reference }, 500);
  }
}

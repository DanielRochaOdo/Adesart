import { handleCadastroEmail } from '../_shared/cadastro-email-handler.ts';

Deno.serve(req => handleCadastroEmail(req));

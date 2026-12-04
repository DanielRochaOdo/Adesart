import { requireHolderEmail, resolveInternalHolderEmail, internalEmailSeller, prepareInternalEmail } from "./internal-completion-email.ts";
import { welcomeEmail } from './welcome-email.ts';

Deno.test('adesao envia documento anexado ao destinatario confirmado sem gerar aceite', async () => {
  let reserved: any;
  const bytes = new TextEncoder().encode('%PDF-1.4 documento enviado');
  const source = { storage: { from: () => ({ download: () => Promise.resolve({ data: new Blob([bytes]), error: null }) }) } };
  const db = {
    from() { throw new Error('Nao deve consultar template, plano ou vendedor zero'); },
    storage: { from: () => ({ upload: () => Promise.resolve({ error: null }) }) },
    rpc(name: string, args: any) {
      if (name !== 'prepare_internal_completion_email') throw new Error('RPC inesperada');
      reserved = args.p_payload;
      return Promise.resolve({ data: 'job-test', error: null });
    },
  };
  const job = await prepareInternalEmail(db, {
    key: 'adesao:test', owner: 'operator-test', kind: 'adesao',
    ...resolveInternalHolderEmail({ titularEmail: 'Confirmado@example.com', titularEmailConfirmed: true }),
    emailSource: 'explicit_confirmation',
    holderName: 'Titular Teste', holderCpf: '00000000000', companyCode: 42, sellerCode: 0,
    participants: [{ nome: 'Titular Teste', plano: 140, tipo: 1 }],
    documents: [{ path: 'operator-test/original.pdf', name: 'Original.pdf' }], sourceClient: source,
  });
  if (job !== 'job-test' || reserved.contract || !reserved.snapshotHash || reserved.documentMode !== 'uploaded') throw new Error('Snapshot incorreto');
  if (reserved.documents[0].fileName !== 'Original.pdf' || reserved.coverageFiles.length !== 0) throw new Error('Anexo incorreto');
  if (reserved.email !== 'confirmado@example.com' || reserved.emailSource !== 'explicit_confirmation') throw new Error('Destinatario substituido');
  if (reserved.vendedorNome !== null || reserved.vendedorTelefone !== null) throw new Error('Vendedor indevido');
  const email = welcomeEmail({ ...reserved, hasCoverageAttachments: false });
  if (email.hasContactButton || email.text.includes('Seu consultor:')) throw new Error('Contato indevido');
  if (!email.text.includes('Titular')) throw new Error('Personalizacao ausente');
});

Deno.test('vendedor informado exige perfil valido e falhas de consulta nao sao omitidas', async () => {
  for (const value of [-1, NaN, 1.5]) {
    let rejected = false;
    try { await internalEmailSeller({}, value); } catch { rejected = true; }
    if (!rejected) throw new Error('Codigo invalido aceito');
  }
  for (const result of [
    { data: null, error: { message: 'database unavailable' } },
    { data: { name: '' }, error: null },
    { data: { name: 'Vendedor Teste', telefone: '85999999999' }, error: null },
  ]) {
    const db = { from: () => ({ select: () => ({ eq: (_key: string, code: string) => {
      if (code !== '123') throw new Error('Codigo substituido');
      return { eq: () => ({ single: () => Promise.resolve(result) }) };
    } }) }) };
    let rejected = false;
    try {
      const seller = await internalEmailSeller(db, 123);
      if (seller.name !== 'Vendedor Teste') throw new Error('Vendedor incorreto');
    } catch { rejected = true; }
    if (rejected !== Boolean(result.error || !result.data?.name)) throw new Error('Validacao divergente');
  }
});

Deno.test("titular: email vazio, invalido ou multiplo bloqueia conclusao", () => {
  for (const value of [null, "", "sem-email", "a@b", "a@b.com,c@d.com", "a @b.com"]) {
    let rejected = false;
    try { requireHolderEmail(value); } catch { rejected = true; }
    if (!rejected) throw new Error(`Email deveria ser rejeitado: ${value}`);
  }
  if (requireHolderEmail(" Titular@Example.com ") !== "titular@example.com") throw new Error("normalizacao");
});
Deno.test('email exige confirmacao explicita e nunca e escolhido de contatos ou ERP', () => {
  const email = resolveInternalHolderEmail({ titularEmail: ' Titular@example.com ', titularEmailConfirmed: true });
  if (email.email !== 'titular@example.com' || email.source !== 'explicit_confirmation') throw new Error('origem');
  for (const body of [{titularEmail:'a@b.com'}, {titularEmail:'a@b.com',titularEmailConfirmed:false},
    {titularEmail:'a@b.com',titularEmailConfirmed:'true'}, {titularEmail:'',titularEmailConfirmed:true},
    {email:'a@b.com'}, {titularEmailConfirmed:true}, {}]) {
    let rejected = false;
    try { resolveInternalHolderEmail(body); } catch { rejected = true; }
    if (!rejected) throw new Error('email ausente, invalido ou ambiguo aceito');
  }
});

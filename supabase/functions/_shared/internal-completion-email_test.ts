import { requireHolderEmail, resolveInternalHolderEmail, internalEmailSeller, prepareInternalEmail } from "./internal-completion-email.ts";
import { welcomeEmail } from './welcome-email.ts';
import { renderInternalContract } from './internal-contract.ts';
import { internalAceitePdf } from "./internal-aceite-pdf.ts";
import { PDFDocument } from "npm:pdf-lib@1.17.1";

Deno.test('adesao sem vendedor prepara aceite e email sem atribuir consultor ao adesionista', async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = Deno.env.get('ERP_TOKEN');
  Deno.env.set('ERP_TOKEN', 'test-only');
  let reserved: any;
  globalThis.fetch = (() => Promise.resolve(Response.json({ dados: [{
    Vigencia: 12, NomeFantazia: 'Empresa teste',
    PrecoPlano: [{ Plano: 140, ValorTitular: 30, ValorDependente: 20 }],
  }] }))) as typeof fetch;
  const db = {
    from(table: string) {
      if (table !== 'contract_templates') throw new Error('Nao deve procurar vendedor zero');
      return { select: () => ({ eq: () => ({ in: () => Promise.resolve({ data: [
        { id: 'template', plan_code: 0, version: 1, body_text: 'Eu, {{NOME_RF}}, pelo período de {{PERIODO_CONTRATO}}.' },
      ], error: null }) }) }) };
    },
    rpc(name: string, args: any) {
      if (name !== 'prepare_internal_completion_email') throw new Error('RPC inesperada');
      reserved = args.p_payload;
      return Promise.resolve({ data: 'job-test', error: null });
    },
  };
  try {
    const job = await prepareInternalEmail(db, {
      key: 'adesao:test', owner: 'operator-test', kind: 'adesao',
      ...resolveInternalHolderEmail({ titularEmail: 'Confirmado@example.com', titularEmailConfirmed: true, dados: { responsavelFinanceiro: { contatoResponsavelFinanceiro: [{tipo:50,dado:'primeiro@example.com'}] } } }),
      emailSource: 'explicit_confirmation',
      holderName: 'Titular Teste', holderCpf: '00000000000', companyCode: 42, sellerCode: 0,
      participants: [{ nome: 'Titular Teste', plano: 140, tipo: 1 }],
    });
    if (job !== 'job-test' || !reserved.contract || !reserved.snapshotHash) throw new Error('Reserva incompleta');
    if (reserved.email !== 'confirmado@example.com' || reserved.emailSource !== 'explicit_confirmation') throw new Error('Destinatario confirmado substituido');
    if (reserved.vendedorNome !== null || reserved.vendedorTelefone !== null) throw new Error('Vendedor indevido');
    const email = welcomeEmail({ ...reserved, hasCoverageAttachments: false });
    if (email.hasContactButton || email.text.includes('Seu consultor:')) throw new Error('Contato indevido');
    if (!email.text.includes('Titular')) throw new Error('Personalizacao ausente');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) Deno.env.delete('ERP_TOKEN');
    else Deno.env.set('ERP_TOKEN', originalToken);
  }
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
Deno.test("aceite: multiplas paginas e data da conclusao preservada", async () => {
  const payload = { completedAt: "2026-12-04T15:00:00Z", nome: "Maria da Conceicao", vendedorNome: "Joao Silva",
    companyCode: 42, kind: "inclusao_dependente", contract: {
      cpf:'00000000000',companyName:'Empresa teste',months:24,
      templates:[{body:'Eu, {{NOME_RF}}, CPF {{CPF_RF}}, pelo período de {{PERIODO_CONTRATO}}. Total R$ {{VALOR_DO_PLANO}}.\n{{DEPENDENTES}}\nSr(a). {{NOME_RF}}, confirma?'}],
      participants:Array.from({length:100},(_,i)=>({nome:`Dependente ${i}`,plano:18,tipo:2,planName:'Plano teste',value:10}))
    } };
  const text = renderInternalContract(payload);
  if (!text.includes('24 (vinte e quatro) meses') || !text.includes('1.000,00')) throw new Error('contrato divergente');
  const bytes = await internalAceitePdf(payload,"test-operation");
  const pdf = await PDFDocument.load(bytes);
  if (pdf.getPageCount() < 3) throw new Error("paginacao ausente");
  if (pdf.getCreationDate()?.toISOString() !== payload.completedAt.replace("Z", ".000Z")) throw new Error("data da conclusao divergente");
  let rejected = false;
  try { await internalAceitePdf({...payload, completedAt:null},"test"); } catch { rejected=true; }
  if (!rejected) throw new Error("PDF sem confirmacao ERP");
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

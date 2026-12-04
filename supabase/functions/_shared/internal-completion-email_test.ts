import { requireHolderEmail, resolveInternalHolderEmail } from "./internal-completion-email.ts";
import { renderInternalContract } from './internal-contract.ts';
import { internalAceitePdf } from "./internal-aceite-pdf.ts";
import { PDFDocument } from "npm:pdf-lib@1.17.1";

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

Deno.test('cliente legado usa apenas email unico do titular verificado; campo explicito invalido nunca e substituido', () => {
  const email = resolveInternalHolderEmail({}, { email: 'Titular@example.com' });
  if (email.email !== 'titular@example.com' || email.source !== 'verified_erp_holder_legacy_client') throw new Error('origem');
  for (const [body, holder] of [[{titularEmail:''},{email:'a@b.com'}],[{},{}],[{},{email:'a@b.com',email2:'c@d.com'}]]) {
    let rejected = false;
    try { resolveInternalHolderEmail(body, holder); } catch { rejected = true; }
    if (!rejected) throw new Error('email ausente, invalido ou ambiguo aceito');
  }
});

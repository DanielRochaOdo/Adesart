import { normalizeDigits, sanitizePlan } from './public-flow.ts';
import { renderTemplate } from './contract-template.ts';
import { applyContractDuration, contractDurationText, vigenciaExtenso } from './contract-duration.ts';

export async function prepareInternalContract(supabase: any, input: {
  holderCpf: string; companyCode: number; participants: any[]; kind: string; savedCompany?: any;
}) {
  const cpf = normalizeDigits(input.holderCpf);
  if (cpf.length !== 11) throw new Error('INTERNAL_CONTRACT_HOLDER_CPF_REQUIRED');
  let company = input.savedCompany;
  if (!company) {
  const token = Deno.env.get('ERP_TOKEN');
  if (!token) throw new Error('ERP_TOKEN_NOT_CONFIGURED');
  const base = Deno.env.get('ERP_BASE_URL') || Deno.env.get('ERP_ENDPOINT') || 'https://odontoart.s4e.com.br';
  const url = new URL('/api/empresa/BuscaEmpresas', base);
  url.search = new URLSearchParams({ token, empresaId: String(input.companyCode) }).toString();
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('ERP_CONTRACT_CATALOG_UNAVAILABLE');
  const result = await response.json();
  company = result?.dados?.[0];
  }
  if (!company) throw new Error('ERP_COMPANY_NOT_FOUND');
  const months = Number(company.Vigencia);
  contractDurationText(months);
  const companyName = String(company.NomeFantazia || company.NomeFantasia || company.RazaoSocial || '').trim();
  if (!companyName) throw new Error('ERP_COMPANY_NAME_UNAVAILABLE');
  const plans = (company.PrecoPlano || company.precoPlano || []).map(sanitizePlan);
  const participants = input.participants.map((p: any) => {
    const plan = plans.find((item: any) => item.Plano === Number(p.plano));
    if (!plan) throw new Error(`INTERNAL_CONTRACT_PLAN_UNAVAILABLE:${p.plano}`);
    const value = Number(input.kind === 'adesao' && Number(p.tipo) === 1 ? plan.ValorTitular : plan.ValorDependente);
    if (!Number.isFinite(value) || value < 0) throw new Error('INTERNAL_CONTRACT_PRICE_INVALID');
    return { nome: String(p.nome), plano: Number(p.plano), tipo: Number(p.tipo), value, planName: plan.nomeExibicao };
  });
  const codes = [...new Set(participants.map((p: any) => p.plano))];
  const { data, error } = await supabase.from('contract_templates')
    .select('id,plan_code,version,body_text,effective_from,effective_until')
    .eq('is_active', true).in('plan_code', [0, ...codes]);
  if (error) throw new Error(`INTERNAL_CONTRACT_TEMPLATE_QUERY_FAILED:${error.message}`);
  const now = Date.now();
  const map = new Map<number, any>((data || []).filter((t: any) =>
    (!t.effective_from || Date.parse(t.effective_from) <= now) && (!t.effective_until || Date.parse(t.effective_until) >= now)
  ).map((t: any) => [Number(t.plan_code), t]));
  const missing = codes.some(code => !map.has(Number(code)));
  const templates = missing ? [map.get(0)] : codes.map(code => map.get(Number(code)));
  if (templates.some(t => !t?.body_text?.trim())) throw new Error('INTERNAL_CONTRACT_NOT_CONFIGURED');
  return { cpf, companyName, months, participants, templates: templates.map(t => ({ id: t.id, version: t.version, body: t.body_text })) };
}

export function renderInternalContract(payload: any) {
  const c = payload.contract;
  if (!c || !payload.completedAt) throw new Error('INTERNAL_CONTRACT_SNAPSHOT_REQUIRED');
  const names = c.participants.map((p: any) => p.nome);
  const beneficiaries = names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
  const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const total = c.participants.reduce((sum: number, p: any) => sum + p.value, 0);
  const replacements = {
    NOME_RF: payload.nome, CPF_RF: c.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'),
    EMPRESA: c.companyName, EMPRESA_CODIGO: String(payload.companyCode), EMAIL: payload.email,
    DATA_ACEITE: new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(payload.completedAt)),
    VALOR_DO_PLANO: total.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), BENEFICIARIOS: beneficiaries,
    PERIODO_CONTRATO: contractDurationText(c.months), VIGENCIA_MESES: String(c.months), PARAMETRO_VIGENCIA: String(c.months), VIGENCIA_EXTENSO: vigenciaExtenso(c.months),
    PLANOS: c.participants.map((p: any) => `${p.tipo === 1 ? 'Titular' : 'Dependente'}: ${p.nome} - ${p.planName} - ${money(p.value)}`).join('\n'),
    DEPENDENTES: c.participants.filter((p: any) => p.tipo !== 1).map((p: any, i: number) => `${i + 1}. ${p.nome} - ${p.planName} - ${money(p.value)}`).join('\n') || 'Sem dependentes nesta adesao',
  };
  const text = c.templates.map((t: any) => renderTemplate(t.body, replacements).trim()).join('\n\n');
  if (/\{\{[^}]+\}\}/.test(text)) throw new Error('INTERNAL_CONTRACT_UNRESOLVED_FIELD');
  return applyContractDuration(text, c.months);
}

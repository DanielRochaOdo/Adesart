import baseMigration from '../supabase/migrations/20260915173000_add_default_public_contract_template.sql?raw';
import { renderTemplate } from '../supabase/functions/_shared/contract-template';
import { applyContractDuration, contractDurationText } from '../supabase/functions/_shared/contract-duration';

// Use the repository's actual Link template; no copied/reworded contract clauses.
export function simulationContract(input: {
  name: string; cpf: string; company: string; beneficiaries: string[];
  monthlyValue: number; months: number; completedAt: string;
}) {
  const template = baseMigration.split('$contract$')[1];
  if (!template) throw new Error('Contrato-base do Link não encontrado na migration.');
  if (!/^\d{11}$/.test(input.cpf) || !input.company.trim() || !Number.isFinite(input.monthlyValue) || input.monthlyValue <= 0) {
    throw new Error('Informe CPF fictício com 11 dígitos, empresa e valor mensal positivo.');
  }
  const names = input.beneficiaries;
  const beneficiaries = names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
  const text = renderTemplate(template, {
    NOME_RF: input.name,
    CPF_RF: input.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4'),
    EMPRESA: input.company,
    DATA_ACEITE: new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(input.completedAt)),
    VALOR_DO_PLANO: input.monthlyValue.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    BENEFICIARIOS: beneficiaries,
    PERIODO_CONTRATO: contractDurationText(input.months),
  });
  return applyContractDuration(text, input.months);
}

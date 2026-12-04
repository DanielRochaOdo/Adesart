import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'vite';

const server = await createServer({ configFile: 'simulation/vite.config.ts', server: { middlewareMode: true } });
try {
  const { simulationContract } = await server.ssrLoadModule('/contract.ts');
  const { contractPdf } = await server.ssrLoadModule('../supabase/functions/_shared/contract-pdf.ts');
  const input = { name: 'Maria Exemplo', cpf: '00000000000', company: 'Empresa de demonstração', beneficiaries: ['João Exemplo'], monthlyValue: 39.90, months: 24, completedAt: '2026-12-04T15:00:00Z' };
  const text = simulationContract(input);
  assert.ok(text.includes('24 (vinte e quatro) meses'));
  assert.ok(text.includes('R$ 39,90'));
  assert.ok(text.includes('beneficiários: João Exemplo'));
  assert.ok(!text.includes('{{'));
  for (const months of [0, 1.5, 1000]) assert.throws(() => simulationContract({ ...input, months }));
  assert.throws(() => simulationContract({ ...input, cpf: '' }));
  assert.throws(() => simulationContract({ ...input, monthlyValue: -1 }));
  mkdirSync('verification.local', { recursive: true });
  for (const automatic of [true, false]) {
    const bytes = await contractPdf(text, { acceptedAt: input.completedAt, automatic, simulation: automatic });
    writeFileSync(`verification.local/aceite-${automatic ? 'simulacao' : 'link'}.pdf`, bytes);
  }
  console.log('Contrato-base, substituições, beneficiários, valores, vigência e geração PDF: OK.');
} finally {
  await server.close();
}

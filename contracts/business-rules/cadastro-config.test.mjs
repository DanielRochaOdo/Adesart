import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function compile(relative, imports, globals = {}) {
  const source = readFileSync(new URL(relative, import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(output, { module, exports: module.exports, require: imports, Error, ...globals });
  return module.exports;
}
const configModule = compile('../../supabase/functions/_shared/cadastro-config.ts', () => { throw new Error('Unexpected import'); });
const rulesModule = compile('../../supabase/functions/_shared/cadastro-rules.ts', () => configModule);
const fixture = { id: 1, ativar_lemmit: true, exigir_arquivo: false, lemmit_dependente: true,
  lemmit_inclusao_dependente: true, situacoes_que_barram: [], planos_validos: [], planos_ocultos: [], codigos_empresa_invalidos: [] };

async function invoke(config, body) {
  let handler, externalCalls = 0;
  const db = { from(table) {
    if (table === 'api_logs') return { insert: async () => ({ error: null }) };
    assert.equal(table, 'cadastro_config');
    return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: config, error: null }) }) }) };
  } };
  compile('../../supabase/functions/lemit-consulta-pessoa/index.ts', name => {
    if (name.startsWith('jsr:')) return {};
    if (name.startsWith('npm:')) return { createClient: () => db };
    if (name.endsWith('cadastro-rules.ts')) return rulesModule;
    if (name.endsWith('cadastro-config.ts')) return configModule;
    throw new Error(`Unexpected import: ${name}`);
  }, {
    Deno: { serve: callback => { handler = callback; }, env: { get: () => 'test-only' } },
    Request, Response, Error, console: { error() {}, log() {} },
    fetch: async () => { externalCalls++; throw new Error('External call forbidden in this scenario'); },
  });
  const response = await handler(new Request('https://local.invalid/lemit', { method: 'POST', body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json(), externalCalls };
}

test('Edge Lemmit rejeita cada contexto desativado antes de chamar servico pago', async () => {
  for (const [contexto, flag] of [['titular', 'ativar_lemmit'], ['dependente', 'lemmit_dependente'], ['inclusao_dependente', 'lemmit_inclusao_dependente']]) {
    const result = await invoke({ ...fixture, [flag]: false }, { cpf: '11122233344', contexto });
    assert.equal(result.status, 409); assert.equal(result.body.code, 'LEMMIT_DISABLED'); assert.equal(result.externalCalls, 0);
  }
});

test('Edge Lemmit recusa configuracao ausente ou contexto ausente sem defaults', async () => {
  const unavailable = await invoke(null, { cpf: '11122233344', contexto: 'titular' });
  assert.equal(unavailable.status, 503); assert.equal(unavailable.externalCalls, 0);
  const missingContext = await invoke(fixture, { cpf: '11122233344' });
  assert.equal(missingContext.status, 400); assert.equal(missingContext.body.code, 'LEMMIT_CONTEXT_REQUIRED'); assert.equal(missingContext.externalCalls, 0);
});

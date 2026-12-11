import { parseCadastroConfig, parseConfigCodesInput, isLemmitEnabled } from './cadastro-config.ts';
import { loadCadastroConfig, loadCadastroRules, isHiddenCadastroPlan, isInvalidCadastroCompany } from './cadastro-rules.ts';

const fixture = () => ({ id: 1, ativar_lemmit: true, exigir_arquivo: false,
  lemmit_dependente: false, lemmit_inclusao_dependente: true,
  situacoes_que_barram: [1, 4, 6], planos_validos: [3, 4, 11, 26],
  planos_ocultos: [' 005 ', '5'], codigos_empresa_invalidos: [' 02 ', '4'] });
const assert = (condition: boolean) => { if (!condition) throw new Error('Assertion failed'); };
const rejects = (fn: () => unknown) => { try { fn(); } catch { return; } throw new Error('Expected rejection'); };

Deno.test('Config: normaliza todos os codigos sem perder listas explicitamente vazias', () => {
  const config = parseCadastroConfig(fixture());
  assert(JSON.stringify(config.planos_ocultos) === '["5"]');
  assert(isHiddenCadastroPlan(5, config));
  assert(isInvalidCadastroCompany(2, config));
  const empty = parseCadastroConfig({ ...fixture(), planos_ocultos: [], planos_validos: [], situacoes_que_barram: [], codigos_empresa_invalidos: [] });
  assert(!isHiddenCadastroPlan(5, empty) && !isInvalidCadastroCompany(2, empty));
});

Deno.test('Config: ausencia, listas invalidas e flags ausentes nunca liberam defaults', () => {
  rejects(() => parseCadastroConfig(null));
  for (const field of Object.keys(fixture())) {
    rejects(() => parseCadastroConfig({ ...fixture(), [field]: undefined }));
  }
  for (const value of [null, '5', ['x'], [-1], [1.5], [true], [2147483648]]) {
    rejects(() => parseCadastroConfig({ ...fixture(), planos_ocultos: value }));
  }
});

Deno.test('Config: editor rejeita a entrada inteira quando um codigo e invalido', () => {
  for (const value of ['5,abc', '5,', '1.5', '-1', '1e2', '2147483648']) rejects(() => parseConfigCodesInput(value));
  assert(JSON.stringify(parseConfigCodesInput(' 005, 4,5 ')) === '[5,4]');
  assert(parseConfigCodesInput(' ').length === 0);
});

Deno.test('Config: cada contexto Lemmit obedece exclusivamente a sua flag', () => {
  for (const enabled of [false, true]) {
    const config = parseCadastroConfig({ ...fixture(), ativar_lemmit: enabled, lemmit_dependente: !enabled, lemmit_inclusao_dependente: enabled });
    assert(isLemmitEnabled(config, 'titular') === enabled);
    assert(isLemmitEnabled(config, 'dependente') === !enabled);
    assert(isLemmitEnabled(config, 'inclusao_dependente') === enabled);
    rejects(() => isLemmitEnabled(config, undefined));
    rejects(() => isLemmitEnabled(config, 'desconhecido'));
  }
});

Deno.test('Config: backend recusa leitura ausente, incompleta ou com erro e relê cada operacao', async () => {
  let data: unknown = fixture(); let error: unknown = null; let reads = 0;
  const db = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { reads++; return { data, error }; } }) }) }) };
  assert(isHiddenCadastroPlan(5, await loadCadastroRules(db)));
  data = { ...fixture(), planos_ocultos: [] };
  assert(!isHiddenCadastroPlan(5, await loadCadastroConfig(db)));
  assert(reads === 2);
  for (const invalid of [null, { ...fixture(), planos_ocultos: null }]) {
    data = invalid;
    for (const load of [loadCadastroRules, loadCadastroConfig]) {
      let failed = false; try { await load(db); } catch { failed = true; } assert(failed);
    }
  }
  data = fixture(); error = new Error('database unavailable');
  try { await loadCadastroConfig(db); } catch (failure) { assert((failure as Error).cause === error); return; }
  throw new Error('Database error was ignored');
});

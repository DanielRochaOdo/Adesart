import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixture = (extra = {}) => ({ id: 1, ativar_lemmit: true, exigir_arquivo: false,
  lemmit_dependente: false, lemmit_inclusao_dependente: false, situacoes_que_barram: [1, 4, 6],
  planos_validos: [3, 4, 11, 26], planos_ocultos: ['5'], codigos_empresa_invalidos: ['2'], ...extra });

function harness(gateProps = {}) {
  const requests = [], errors = [], events = new Map(), modules = new Map();
  let realtime, interval, renderer, state, mounts = 0;
  const eventTarget = { addEventListener: (name, callback) => events.set(name, callback), removeEventListener: name => events.delete(name) };
  const supabase = {
    from(table) {
      const query = {
        select: () => query, eq: () => query, abortSignal: () => query,
        order: async () => ({ data: [], error: null }),
        maybeSingle: () => new Promise(resolve => { requests.push({ resolve, done: false }); }),
      };
      assert.ok(['cadastro_config', 'cadastro_planos_map', 'cadastro_parentesco_map'].includes(table));
      return query;
    },
    channel: () => ({ on: (_event, _filter, callback) => { realtime = callback; return { subscribe: () => ({ unsubscribe() {} }) }; } }),
  };
  const load = (file) => {
    if (modules.has(file)) return modules.get(file);
    if (file.endsWith('/lib/supabase') || file.endsWith('\\lib\\supabase')) return { supabase };
    if (file.endsWith('AuthContext')) return { useAuth: () => ({ profile: null }) };
    const filename = [file, `${file}.tsx`, `${file}.ts`].find(existsSync);
    const source = readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({})');
    const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const module = { exports: {} };
    modules.set(file, module.exports);
    vm.runInNewContext(output, {
      module, exports: module.exports, AbortSignal,
      require: name => name.startsWith('.') ? load(path.resolve(path.dirname(filename), name)) : require(name),
      console: { error: (...args) => errors.push(args), warn: (...args) => errors.push(args) },
      document: { ...eventTarget, visibilityState: 'visible' },
      window: { ...eventTarget, setInterval: callback => { interval = callback; return 1; }, clearInterval() {} },
    }, { filename });
    return module.exports;
  };
  const { ConfigCadastroProvider, useConfigCadastro } = load(path.join(root, 'src/contexts/ConfigCadastroContext'));
  const { CadastroConfigGate } = load(path.join(root, 'src/components/cadastro/CadastroConfigGate'));
  const { DependentesSection } = load(path.join(root, 'src/components/cadastro/DependentesSection'));
  function Form() {
    const [file, setFile] = React.useState(null);
    React.useEffect(() => { mounts++; }, []);
    return React.createElement(React.Fragment, null,
      React.createElement('input', { type: 'file', retainedFile: file, onChange: e => setFile(e.target.files[0]) }),
      React.createElement(DependentesSection, { dependentes: [], planos: [{ Plano: 5 }, { Plano: 4 }], funcionarioCadastro: 1, onChange() {} }));
  }
  function Observer() {
    state = useConfigCadastro();
    return React.createElement(CadastroConfigGate, gateProps, React.createElement(Form));
  }
  return {
    requests, errors, events,
    get state() { return state; }, get mounts() { return mounts; },
    get tree() { return renderer.root; },
    realtime: () => realtime(), interval: () => interval(),
    async mount() { await act(async () => { renderer = TestRenderer.create(React.createElement(ConfigCadastroProvider, null, React.createElement(Observer))); }); },
    async respond(data = fixture(), error = null) {
      const request = requests.find(r => !r.done); assert.ok(request, 'pending config request');
      request.done = true;
      await act(async () => request.resolve({ data, error }));
    },
    async settle(data = fixture()) { for (let i = 0; i < 10 && requests.some(r => !r.done); i++) await this.respond(data); },
    async close() { await act(async () => renderer.unmount()); },
  };
}

test('falha inicial bloqueia o formulario; tentativa seguinte exige configuracao completa', async () => {
  const h = harness(); await h.mount();
  try {
    assert.equal(h.tree.findAllByType('input').length, 0);
    await h.respond(null, new Error('network unavailable'));
    assert.equal(h.state.config, null); assert.match(h.state.configError, /configurações/);
    assert.equal(h.tree.findByType('fieldset').props.disabled, true);
    await act(async () => { void h.state.loadConfig().catch(() => {}); });
    await h.settle();
    assert.equal(h.state.config.planos_ocultos[0], '5');
    assert.equal(h.tree.findByType('fieldset').props.disabled, false);
  } finally { await h.close(); }
});

test('revalidacao da modal preserva a digitacao do CPF do dependente', async () => {
  const h = harness({ editingEnrollment: true }); await h.mount();
  try {
    const fieldset = () => h.tree.findByType('fieldset').props;
    assert.equal(fieldset().disabled, true);
    await h.settle();
    await act(async () => h.tree.findAllByType('button').find(n => n.children.includes('Adicionar Dependente')).props.onClick());
    const cpf = () => h.tree.find(n => n.type === 'input' && n.props.maxLength === 14 && n.props.inputMode === 'numeric');
    const input = cpf();
    const type = value => act(async () => cpf().props.onChange({ target: { value } }));
    await type('12345678');
    for (const refresh of [h.interval, h.realtime, h.events.get('focus'), h.events.get('visibilitychange')]) {
      await act(async () => refresh());
      assert.equal(fieldset()['aria-busy'], true);
      assert.equal(fieldset().disabled, false);
      assert.equal(fieldset().inert, undefined);
      assert.equal(fieldset().hidden, false);
      assert.equal(cpf().props.value, '123.456.78');
      await type('123.456.789');
      await h.settle();
      assert.equal(cpf(), input);
      assert.equal(cpf().props.value, '123.456.789');
      await type('123.456.78');
    }
  } finally { await h.close(); }
});

test('falha ao atualizar remove regras antigas sem desmontar formulario nem perder anexo', async () => {
  const h = harness({ editingEnrollment: true }); await h.mount(); await h.settle();
  try {
    const photo = { name: 'foto.jpg' };
    const input = () => h.tree.findAllByType('input').find(n => n.props.type === 'file');
    await act(async () => input().props.onChange({ target: { files: [photo] } }));
    await act(async () => h.events.get('focus')());
    await h.respond(null, new Error('offline'));
    assert.equal(h.state.config, null); assert.equal(h.tree.findByType('fieldset').props.hidden, true);
    assert.equal(h.tree.findByType('fieldset').props.disabled, true);
    assert.equal(h.tree.findByType('fieldset').props.inert, '');
    await act(async () => h.interval()); await h.settle(fixture({ exigir_arquivo: true }));
    assert.equal(h.state.config.exigir_arquivo, true);
    assert.equal(input().props.retainedFile, photo); assert.equal(h.mounts, 1);
  } finally { await h.close(); }
});

test('evento durante leitura exige consulta nova e nao publica resposta obsoleta', async () => {
  const h = harness(); await h.mount(); await h.settle();
  try {
    await act(async () => { h.interval(); h.realtime(); });
    await h.respond(fixture({ planos_ocultos: [] }));
    assert.equal(h.state.configLoading, true);
    assert.equal(h.tree.findByType('fieldset').props.disabled, true);
    assert.equal(h.state.config.planos_ocultos[0], '5');
    await h.respond(fixture({ planos_ocultos: ['5', '4'], lemmit_dependente: true }));
    assert.equal(h.state.config.lemmit_dependente, true);
    assert.deepEqual([...h.state.config.planos_ocultos], ['5', '4']);
  } finally { await h.close(); }
});

test('seletor real oculta plano 5 e acompanha alteracoes sem reabrir formulario', async () => {
  const h = harness(); await h.mount(); await h.settle();
  try {
    await act(async () => h.tree.findAllByType('button').find(n => n.children.includes('Adicionar Dependente')).props.onClick());
    const options = () => h.tree.findAllByType('select').find(n => n.props.value === '' && n.findAllByType('option').some(o => Number(o.props.value) === 4))
      .findAllByType('option').map(o => String(o.props.value));
    assert.ok(!options().includes('5'));
    await act(async () => h.realtime()); await h.settle(fixture({ planos_ocultos: [] }));
    assert.ok(options().includes('5'));
    await act(async () => h.realtime()); await h.settle(fixture({ planos_ocultos: [' 005 '] }));
    assert.ok(!options().includes('5'));
    await act(async () => h.realtime()); await h.respond(null, new Error('unavailable'));
    assert.equal(h.tree.findAllByType('option').some(o => Number(o.props.value) === 5), false);
  } finally { await h.close(); }
});

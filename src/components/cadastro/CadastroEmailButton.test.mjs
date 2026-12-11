import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

const require = createRequire(import.meta.url);
const empty = { suggestedEmail: '', preparationError: null, sourceJobId: null, documents: [], history: [] };
async function harness(respond, context = empty) {
  const requests = [], uploads = [];
  const api = {
    functions: { invoke: async (name, { body }) => {
      assert.equal(name, 'cadastro-email'); requests.push(body);
      return body.action === 'status' ? { data: context } : respond(body);
    } },
    storage: { from: () => ({ upload: async (path, file) => { uploads.push({path,file}); return {error:null}; } }) },
    from() { throw new Error('Email UI must not update cadastro or call ERP'); },
  };
  const cache = new Map();
  function load(file) {
    if(cache.has(file.pathname)) return cache.get(file.pathname);
    const module = { exports: {} };
    const compiled = ts.transpileModule(readFileSync(file,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020}}).outputText;
    vm.runInNewContext(compiled, {module,exports:module.exports,crypto,Error,Response,Date,document:{body:{}},console,
      require(name) {
        if (name.endsWith('/supabase') || name === './supabase') return {supabase:api};
        if (name.endsWith('/AuthContext')) return {useAuth:()=>({profile:{id:'operator-test'}})};
        if (name === 'react-dom') return {createPortal:element=>element};
        if (name === 'lucide-react') return {Mail:()=>React.createElement('svg')};
        if (name.startsWith('.')) return load(new URL(`${name}.ts`,file));
        return require(name);
      },
    });
    cache.set(file.pathname,module.exports);return module.exports;
  }
  const {CadastroEmailButton}=load(new URL('./CadastroEmailButton.tsx',import.meta.url));
  let renderer;
  await act(async()=>{renderer=TestRenderer.create(React.createElement(CadastroEmailButton,{cadastroId:'cadastro-test'}), {createNodeMock:()=>({showModal(){}})});});
  await act(async()=>{renderer.root.findByProps({'aria-label':'Enviar ou reenviar e-mail'}).props.onClick({stopPropagation(){}});});
  const changeEmail=async value=>act(async()=>renderer.root.findByProps({type:'email'}).props.onChange({target:{value}}));
  const submit=async()=>act(async()=>renderer.root.findByType('form').props.onSubmit({preventDefault(){}}));
  return {renderer,requests,uploads,changeEmail,submit,close:()=>act(()=>renderer.unmount())};
}

test('Cadastradas allows a new recipient without attachment and only calls the email endpoint',async()=>{
  const h=await harness(()=>({data:{delivery:{queued:true,jobId:'job',status:'pending'},message:'E-mail na fila'}}));
  try {
    assert.equal(h.renderer.root.findByProps({type:'email'}).props.value,'');
    await h.changeEmail('novo@example.test');await h.submit();
    const sent=h.requests.find(r=>r.action==='send');
    assert.equal(sent.email,'novo@example.test');assert.equal(sent.attachmentMode,'none');assert.equal(sent.documents.length,0);
    assert.equal(h.uploads.length,0);assert.match(JSON.stringify(h.renderer.toJSON()),/E-mail na fila/);
  }finally{h.close();}
});

test('lost email response preserves intent; a deliberate resend after confirmation gets a new identity',async()=>{
  let call=0;
  const h=await harness(()=>++call===1?{error:new Error('response lost')}:{data:{delivery:{queued:true,jobId:'job',status:'pending'},message:'E-mail na fila'}}, {...empty,suggestedEmail:'a@example.test'});
  try {
    await h.submit();await h.submit();await h.submit();
    const sent=h.requests.filter(r=>r.action==='send');
    assert.equal(sent[0].requestId,sent[1].requestId);assert.notEqual(sent[1].requestId,sent[2].requestId);
    assert.equal(sent.length,3);
  }finally{h.close();}
});

test('an oversized selected contract produces an error before any upload or send',async()=>{
  const h=await harness(()=>{throw new Error('Should not send');},{...empty,suggestedEmail:'a@example.test'});
  try {
    await act(async()=>h.renderer.root.findByType('select').props.onChange({target:{value:'upload'}}));
    await act(async()=>h.renderer.root.findByProps({type:'file'}).props.onChange({target:{files:[{name:'Contrato.pdf',size:6*1024*1024}]}}));
    await h.submit();
    assert.equal(h.uploads.length,0);assert.equal(h.requests.filter(r=>r.action==='send').length,0);
    assert.match(JSON.stringify(h.renderer.toJSON()),/5 MB/);
  }finally{h.close();}
});

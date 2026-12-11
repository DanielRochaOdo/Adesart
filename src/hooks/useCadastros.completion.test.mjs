import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { CadastroOperationError } from '../lib/cadastroOperationError.ts';

const require=createRequire(import.meta.url);
async function harness(fetchResult, row=null, readError=null) {
 const requests=[], reads=[], writes=[];
 let state,renderer;
 const supabase={
  auth:{getSession:async()=>({data:{session:{access_token:'test-session'}}})},
  from(table){
   const query={select:()=>query,eq:(field,value)=>{reads.push({table,field,value});return query;},
    maybeSingle:async()=>({data:row,error:readError}),single:async()=>({data:row,error:readError}),
    update:(value)=>{writes.push(value);throw new Error('Unexpected client PATCH');}};
   return query;
  },
 };
 const source=readFileSync(new URL('./useCadastros.ts',import.meta.url),'utf8')
  .replaceAll('import.meta.env',"({VITE_SUPABASE_URL:'https://backend.example.test'})");
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 const module={exports:{}};
 vm.runInNewContext(compiled,{module,exports:module.exports,Error,DOMException,Map,Date,
  console:{error(){},warn(){}},
  require:name=>name==='../lib/supabase'?{supabase}:name==='../contexts/AuthContext'?{useAuth:()=>({profile:null})}:name==='../lib/cadastroOperationError'?{CadastroOperationError}:require(name),
  fetch:async(url,options)=>{requests.push({url,options});return fetchResult();},
 });
 function Observer(){state=module.exports.useCadastros();return null;}
 await act(async()=>{renderer=TestRenderer.create(React.createElement(Observer));});
 return {requests,reads,writes,send:()=>state.enviarParaERP('cadastro-test',{dados:{dependente:[]}}),close:()=>act(()=>renderer.unmount())};
}

test('HTTP conflict preserves backend decision and never rolls back or looks up CPF',async()=>{
 const h=await harness(()=>new Response(JSON.stringify({error:'Aguarde a conclusão.',code:'COMPLETION_IN_PROGRESS',completionAttemptId:'attempt-test'}),{status:409}));
 try{
  await assert.rejects(h.send(),e=>e instanceof CadastroOperationError&&e.code==='COMPLETION_IN_PROGRESS');
  assert.equal(h.requests.length,1);assert.equal(h.reads.length,0);assert.equal(h.writes.length,0);
 }finally{h.close();}
});

test('response loss uses only the same persisted cadastro and never resends ERP',async()=>{
 const stored={success:true,data:{dados:{codigo:42}},canonicalSync:{ok:true,cadastro_id:'cadastro-test'}};
 const h=await harness(()=>{throw Object.assign(new Error('aborted'),{name:'AbortError'});},{id:'cadastro-test',status:'enviado',erp_response:stored});
 try{
  assert.equal(await h.send(),stored);assert.equal(h.requests.length,1);assert.equal(h.writes.length,0);
  assert.deepEqual(h.reads,[{table:'cadastros',field:'id',value:'cadastro-test'}]);
 }finally{h.close();}
});

test('missing confirmation or failed lookup cannot fabricate a completed adhesion',async()=>{
 for(const readError of [null,new Error('database unavailable')]){
  const original=Object.assign(new Error('aborted'),{name:'AbortError'});
  const h=await harness(()=>{throw original;},null,readError);
  try{
   await assert.rejects(h.send(),e=>e.cause===original&&(!readError||e.confirmationError===readError));
   assert.equal(h.requests.length,1);assert.equal(h.writes.length,0);
  }finally{h.close();}
 }
});

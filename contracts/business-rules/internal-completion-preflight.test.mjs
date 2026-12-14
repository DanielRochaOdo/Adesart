import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { cadastroCepError } from '../../supabase/functions/_shared/cadastro-address.ts';

const cases=JSON.parse(readFileSync(new URL('./cadastro-cep.cases.json',import.meta.url),'utf8'));
const jsonResponse=(body,status=200)=>new Response(JSON.stringify(body),{status});

function handlerHarness(existing={id:'cadastro-test',status:'incompleto'}) {
 let handler;
 const actions=[];
 const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:existing,error:null})};
 const attempt={
  id:'attempt-test',
  closePreparation:async()=>{actions.push('close-preparation');},
  failure:async()=>{throw new Error('Unexpected failure');},
 };
 const modules={
  '../_shared/internal-completion-email.ts':{existingInternalEmailResult:async()=>({status:'skipped'})},
  '../_shared/internal-email-documents.ts':{},
  '../_shared/internal-completion-attempt.ts':{beginInternalCompletion:async()=>{actions.push('begin');return {attempt};}},
  '../_shared/cadastro-rules.ts':{loadCadastroConfig:async()=>{throw new Error('Validation must precede ERP/config calls');}},
  '../_shared/public-flow.ts':{
   createServiceClient:()=>({from:()=>query}),
   requireInternalUser:async()=>({user:{id:'owner-test'}}),jsonResponse,corsHeaders:{},
  },
  '../_shared/cpf-uniqueness.ts':{},
  '../_shared/cadastro-address.ts':{cadastroCepError},
  'jsr:@supabase/functions-js/edge-runtime.d.ts':{},
 };
 const source=readFileSync(new URL('../../supabase/functions/erp-novo-usuario2/index.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(compiled,{
  exports:{},require:name=>{assert.ok(name in modules,`Unexpected import: ${name}`);return modules[name];},
  Deno:{serve:callback=>{handler=callback;}},Response,
  fetch:()=>{actions.push('ERP');throw new Error('ERP must not receive invalid CEP');},
 });
 return {actions,send:cep=>handler(new Request('https://backend.example.test/erp-novo-usuario2',{
  method:'POST',headers:{'X-Cadastro-Id':'cadastro-test','Content-Type':'application/json'},
  body:JSON.stringify({empresa:'10',dados:{responsavelFinanceiro:{nome:'Teste',endereco:{cep}},dependente:[]}}),
 }))};
}

test('Web/iOS and backend reject the incident seven-digit CEP and preserve leading zeros',()=>{
 for(const {cep,valid} of cases) assert.equal(cadastroCepError(cep)===null,valid,`CEP ${cep}`);
});

test('the real completion handler closes invalid preparation before any ERP call',async()=>{
 for(const {cep,valid} of cases.filter(item=>!item.valid)) {
  const h=handlerHarness();
  const response=await h.send(cep);
  assert.equal(response.status,422);
  assert.equal((await response.json()).code,'CADASTRO_CEP_INVALID');
  assert.deepEqual(h.actions,['begin','close-preparation']);
 }
});

test('an already completed operation replays even if the caller still has an invalid address',async()=>{
 const h=handlerHarness({id:'cadastro-test',status:'enviado',erp_response:{success:true,data:{dados:{codigo:42}}}});
 const response=await h.send('6011014');
 assert.equal(response.status,200);
 const body=await response.json();
 assert.equal(body.success,true);assert.equal(body.reused,true);
 assert.deepEqual(h.actions,[]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const owner = '00000000-0000-4000-8000-000000000001';
const cadastro = '00000000-0000-4000-8000-000000000002';
async function database() {
 const db = new PGlite();
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 SELECT set_config('request.jwt.claims','{"role":"service_role"}',false);
 CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
 INSERT INTO auth.users VALUES ('${owner}');
 CREATE TABLE public_contract_sessions(id uuid PRIMARY KEY);
 CREATE TABLE cadastros(id uuid PRIMARY KEY,status text,erp_response jsonb);
 CREATE TABLE api_logs(endpoint text,success boolean,request_body jsonb);
 CREATE TABLE contract_delivery_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),contract_session_id uuid NOT NULL REFERENCES public_contract_sessions,
 channel text, status text CONSTRAINT contract_delivery_jobs_status_check CHECK(status IN ('pending','processing','retry','sent','failed')),
 last_error text, payload jsonb NOT NULL, attempts integer DEFAULT 0, next_attempt_at timestamptz,updated_at timestamptz);
 INSERT INTO cadastros VALUES ('${cadastro}','incompleto',null);`);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261204120000_internal_completion_email.sql', import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../supabase/migrations/20261204200000_optional_internal_completion_email.sql', import.meta.url),'utf8'));
 return db;
}
const prepare = async (db,key,hash='same') => (await db.query('SELECT prepare_internal_completion_email($1,$2,$3) AS id',[key,owner,JSON.stringify({snapshotHash:hash,email:'titular@example.test'})])).rows[0].id;
const job = async (db,id) => (await db.query('SELECT * FROM contract_delivery_jobs WHERE id=$1',[id])).rows[0];

test('sem email: conclusao ERP nao libera envio; retira fila anterior e preserva entregas iniciadas', async () => {
 const db = await database();
 const skip = async key => (await db.query('SELECT skip_internal_completion_email($1,$2) AS id',[key,owner])).rows[0].id;
 try {
  const key = `adesao:${cadastro}`;
  const id = await prepare(db,key);
  assert.equal(await skip(key),id);
  await db.query("UPDATE cadastros SET status='enviado',erp_response=$1 WHERE id=$2",[JSON.stringify({success:true}),cadastro]);
  assert.equal((await job(db,id)).status,'skipped');
  await assert.rejects(db.query('SELECT retry_internal_completion_email($1)',[id]),/INTERNAL_EMAIL_NOT_RETRYABLE/);
  const dep = await skip('dependentes:no-email');
  await db.query('INSERT INTO api_logs VALUES ($1,$2,$3)',['erp-novo-dependente',true,JSON.stringify({completion_operation_key:'dependentes:no-email'})]);
  assert.equal((await job(db,dep)).status,'skipped');
  const retry = await skip('dependentes:retry');
  assert.equal(await prepare(db,'dependentes:retry'),retry);
  assert.equal((await job(db,retry)).status,'awaiting_erp');
  await db.query("UPDATE contract_delivery_jobs SET status='sent' WHERE id=$1",[retry]);
  await assert.rejects(skip('dependentes:retry'),/COMPLETION_OPERATION_CONFLICT/);
  assert.equal((await db.query("SELECT has_function_privilege('authenticated','skip_internal_completion_email(text,uuid)','EXECUTE') AS allowed")).rows[0].allowed,false);
 } finally { await db.close(); }
});

test('adesao: fila somente apos ERP confirmado; replay preserva envio e destinatario', async () => {
 const db=await database();
 try {
  const id=await prepare(db,`adesao:${cadastro}`);
  assert.equal((await job(db,id)).status,'awaiting_erp');
  await db.query("UPDATE cadastros SET status='enviado',erp_response=$1 WHERE id=$2",[JSON.stringify({success:true}),cadastro]);
  assert.equal((await job(db,id)).status,'pending');
  assert.ok((await job(db,id)).payload.completedAt);
  await db.query("UPDATE contract_delivery_jobs SET status='sent' WHERE id=$1",[id]);
  assert.equal(await prepare(db,`adesao:${cadastro}`),id);
  await db.query("UPDATE cadastros SET status='enviado' WHERE id=$1",[cadastro]);
  assert.equal((await job(db,id)).status,'sent');
  await assert.rejects(prepare(db,`adesao:${cadastro}`,'other'),/COMPLETION_OPERATION_CONFLICT/);
 } finally { await db.close(); }
});

test('dependentes: falha nao libera fila; sucesso libera apenas a operacao correta',async()=>{
 const db=await database();
 try {
  const id=await prepare(db,'dependentes:operation');
  const other=await prepare(db,'dependentes:other');
  await db.query('INSERT INTO api_logs VALUES ($1,$2,$3)',['erp-novo-dependente',false,JSON.stringify({completion_operation_key:'dependentes:operation'})]);
  assert.equal((await job(db,id)).status,'awaiting_erp');
  await db.query('INSERT INTO api_logs VALUES ($1,$2,$3)',['erp-novo-dependente',true,JSON.stringify({completion_operation_key:'dependentes:operation'})]);
  assert.equal((await job(db,id)).status,'pending');
  assert.equal((await job(db,other)).status,'awaiting_erp');
 } finally {await db.close();}
});

test('rollback da conclusao tambem desfaz liberacao do email; permissoes restritas',async()=>{
 const db=await database();
 try {
  const id=await prepare(db,`adesao:${cadastro}`);
  await db.exec('BEGIN');
  await db.query("UPDATE cadastros SET status='enviado',erp_response=$1 WHERE id=$2",[JSON.stringify({success:true}),cadastro]);
  await db.exec('ROLLBACK');
  assert.equal((await job(db,id)).status,'awaiting_erp');
  const permissions=await db.query("SELECT has_function_privilege('authenticated','prepare_internal_completion_email(text,uuid,jsonb)','EXECUTE') AS allowed");
  assert.equal(permissions.rows[0].allowed,false);
 } finally {await db.close();}
});

test('cliente nao pode liberar email por PATCH e retry nao reenvia job entregue',async()=>{
 const db=await database();
 try {
  const id=await prepare(db,`adesao:${cadastro}`);
  await db.query("SELECT set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated'})]);
  await db.query("UPDATE cadastros SET status='enviado',erp_response=$1 WHERE id=$2",[JSON.stringify({success:true}),cadastro]);
  assert.equal((await job(db,id)).status,'awaiting_erp');
  await assert.rejects(db.query('SELECT retry_internal_completion_email($1)',[id]),/INTERNAL_EMAIL_NOT_RETRYABLE/);
  await db.query("UPDATE contract_delivery_jobs SET status='failed' WHERE id=$1",[id]);
  await db.query('SELECT retry_internal_completion_email($1)',[id]);
  assert.equal((await job(db,id)).status,'retry');
  await db.query("UPDATE contract_delivery_jobs SET status='sent' WHERE id=$1",[id]);
  await assert.rejects(db.query('SELECT retry_internal_completion_email($1)',[id]),/INTERNAL_EMAIL_NOT_RETRYABLE/);
 } finally {await db.close();}
});

test('Web envia chave de operacao no endpoint correto em inclusao nova e retomada',async()=>{
 const {default:ts}=await import('typescript');
 for(const name of ['InclusaoDependenteModal','ContinuarInclusaoDependenteModal']){
  const source=await readFile(new URL(`../../src/components/cadastro/${name}.tsx`,import.meta.url),'utf8');
  const tree=ts.createSourceFile(name+'.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  let found=false;
  function visit(node){
   if(ts.isCallExpression(node)&&node.expression.getText(tree)==='fetch'&&node.arguments[0]?.getText(tree).includes('/erp-novo-dependente')){
    found=true;
    assert.match(node.arguments[1].getText(tree),/X-Idempotency-Key/);
   }
   ts.forEachChild(node,visit);
  }
  visit(tree);assert.ok(found,name);
 }
});

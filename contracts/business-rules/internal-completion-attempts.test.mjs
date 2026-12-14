import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const owner='00000000-0000-4000-8000-000000000001';
const cadastro='00000000-0000-4000-8000-000000000002';
const key=`adesao:${cadastro}`;
async function database() {
 const db=new PGlite();
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 SELECT set_config('request.jwt.claims','{"role":"service_role"}',false);
 CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY);
 INSERT INTO auth.users VALUES ('${owner}');
 CREATE TABLE public_contract_sessions(id uuid PRIMARY KEY);
 CREATE TABLE cadastros(id uuid PRIMARY KEY,status text,erp_response jsonb);
 CREATE TABLE api_logs(endpoint text,success boolean,request_body jsonb);
 CREATE TABLE contract_delivery_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),contract_session_id uuid NOT NULL REFERENCES public_contract_sessions,
 channel text,status text CONSTRAINT contract_delivery_jobs_status_check CHECK(status IN ('pending','processing','retry','sent','failed')),
 last_error text,payload jsonb NOT NULL,attempts integer DEFAULT 0,next_attempt_at timestamptz,updated_at timestamptz,created_at timestamptz DEFAULT now());
 INSERT INTO cadastros VALUES ('${cadastro}','incompleto',null);`);
 for(const migration of ['20261204120000_internal_completion_email','20261204200000_optional_internal_completion_email','20261210190000_internal_completion_attempts','20261211120000_cadastro_email_delivery','20261214133000_internal_completion_diagnostics']) {
  await db.exec(await readFile(new URL(`../../supabase/migrations/${migration}.sql`,import.meta.url),'utf8'));
 }
 return db;
}
const begin=async(db,request={dados:{nome:'Titular'}},operation=key)=>(await db.query('SELECT begin_internal_completion_attempt($1,$2,$3) AS result',[operation,owner,request])).rows[0].result;
const payload=(hash='same')=>({snapshotHash:hash,email:'titular@example.test',internalCompletion:true});
const prepare=async(db,id,value=payload())=>(await db.query('SELECT prepare_internal_attempt_email($1,$2) AS id',[id,value])).rows[0].id;
const sending=(db,id)=>db.query('SELECT mark_internal_completion_sending($1)',[id]);
const outcome=(db,id,state,body=null)=>db.query('SELECT record_internal_completion_outcome($1,$2,$3)',[id,state,body]);
const attempt=async(db,id)=>(await db.query('SELECT * FROM internal_completion_attempts WHERE id=$1',[id])).rows[0];
const job=async(db)=>(await db.query('SELECT * FROM contract_delivery_jobs WHERE operation_key=$1',[key])).rows[0];
const expire=(db,id)=>db.query("UPDATE internal_completion_attempts SET lease_expires_at=now()-interval '1 second' WHERE id=$1",[id]);

test('email preparation failure cannot block a confirmed cadastro or permit another ERP send',async()=>{
 const db=await database();try{
  const a=await begin(db);
  await db.query('UPDATE internal_completion_attempts SET email_error=$2 WHERE id=$1',[a.attemptId,'Storage unavailable']);
  await sending(db,a.attemptId); // No email_snapshot or delivery job exists.
  const response={success:true,completionAttemptId:a.attemptId,welcomeDelivery:{queued:false,status:'failed',error:'Storage unavailable'}};
  await outcome(db,a.attemptId,'erp_confirmed',response);
  await db.query("UPDATE cadastros SET status='enviado',erp_response=$2 WHERE id=$1",[cadastro,response]);
  await outcome(db,a.attemptId,'confirmed',response);
  assert.equal((await begin(db)).action,'replay');
  assert.equal((await attempt(db,a.attemptId)).email_error,'Storage unavailable');
  assert.equal(await job(db),undefined);
 }finally{await db.close();}
});

test('a delivery release database error preserves completion and its diagnostic',async()=>{
 const db=await database();try{
  const a=await begin(db);await prepare(db,a.attemptId);await sending(db,a.attemptId);
  await db.exec(`CREATE FUNCTION fail_email_release() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated email failure'; END $$;
   CREATE TRIGGER fail_email_release BEFORE UPDATE ON contract_delivery_jobs FOR EACH ROW EXECUTE FUNCTION fail_email_release();`);
  const response={success:true,completionAttemptId:a.attemptId};
  await outcome(db,a.attemptId,'erp_confirmed',response);
  await db.query("UPDATE cadastros SET status='enviado',erp_response=$2 WHERE id=$1",[cadastro,response]);
  await outcome(db,a.attemptId,'confirmed',response);
  assert.match((await attempt(db,a.attemptId)).email_error,/EMAIL_RELEASE_FAILED.*simulated email failure/);
  assert.equal((await job(db)).status,'awaiting_erp');
  assert.equal((await begin(db)).action,'replay');
 }finally{await db.close();}
});

test('manual resends preserve cadastro and previous deliveries; concurrent/replayed intent queues once',async()=>{
 const db=await database();try{
  await db.query("UPDATE cadastros SET status='enviado',erp_response=$2 WHERE id=$1",[cadastro,{success:true,data:{codigo:42}}]);
  const request='00000000-0000-4000-8000-000000000010';
  const manual={manualDelivery:true,snapshotHash:'intent-1',email:'novo@example.test',documentMode:'none',documents:[]};
  const enqueue=(id=request,p=manual,actor=owner)=>db.query('SELECT queue_cadastro_email($1,$2,$3,$4) AS id',[cadastro,actor,id,p]);
  const [first,replay]=await Promise.all([enqueue(),enqueue()]);
  assert.equal(first.rows[0].id,replay.rows[0].id);
  await db.query("UPDATE contract_delivery_jobs SET status='sent',attempts=1 WHERE id=$1",[first.rows[0].id]);
  assert.equal((await enqueue()).rows[0].id,first.rows[0].id);
  await assert.rejects(enqueue(request,{...manual,snapshotHash:'changed',email:'other@example.test'}),/EMAIL_REQUEST_CONFLICT/);
  const second=(await enqueue('00000000-0000-4000-8000-000000000011')).rows[0].id;
  assert.notEqual(second,first.rows[0].id);
  const rows=(await db.query('SELECT status,attempts FROM contract_delivery_jobs ORDER BY created_at,id')).rows;
  assert.equal(rows.length,2);assert.equal(rows.filter(r=>r.status==='sent'&&r.attempts===1).length,1);
  assert.deepEqual((await db.query('SELECT erp_response FROM cadastros WHERE id=$1',[cadastro])).rows[0].erp_response,{success:true,data:{codigo:42}});
 }finally{await db.close();}
});

test('manual email requires completed cadastro and service role; replay cannot change actor',async()=>{
 const db=await database();try{
  const args=[cadastro,owner,'00000000-0000-4000-8000-000000000012',{manualDelivery:true,email:'a@example.test',snapshotHash:'intent'}];
  const sql='SELECT queue_cadastro_email($1,$2,$3,$4)';
  await assert.rejects(db.query(sql,args),/EMAIL_CADASTRO_NOT_COMPLETED/);
  await db.query("UPDATE cadastros SET status='enviado' WHERE id=$1",[cadastro]);
  await db.query(sql,args);
  const actor2='00000000-0000-4000-8000-000000000013';
  await db.query('INSERT INTO auth.users VALUES($1)',[actor2]);
  await assert.rejects(db.query(sql,[cadastro,actor2,args[2],args[3]]),/EMAIL_REQUEST_CONFLICT/);
  const grants=(await db.query(`SELECT has_function_privilege('authenticated','queue_cadastro_email(uuid,uuid,uuid,jsonb)','execute') AS client,
    has_function_privilege('anon','queue_cadastro_email(uuid,uuid,uuid,jsonb)','execute') AS anon,
    has_function_privilege('service_role','queue_cadastro_email(uuid,uuid,uuid,jsonb)','execute') AS service`)).rows[0];
  assert.deepEqual(grants,{client:false,anon:false,service:true});
 }finally{await db.close();}
});

test('concurrent requests acquire only one sender and immutable preparation',async()=>{
 const db=await database();try{
  const results=await Promise.all([begin(db),begin(db)]);
  assert.equal(results.filter(r=>r.action==='acquired').length,1);
  assert.equal(results.filter(r=>r.code==='COMPLETION_IN_PROGRESS').length,1);
  const id=results.find(r=>r.attemptId).attemptId;
  const jobId=await prepare(db,id);
  assert.equal(await prepare(db,id),jobId);
  await assert.rejects(prepare(db,id,payload('changed')),/COMPLETION_SNAPSHOT_CONFLICT/);
  await sending(db,id);
  await assert.rejects(sending(db,id),/COMPLETION_ATTEMPT_EXPIRED/);
 }finally{await db.close();}
});

test('expired preparation can be replaced but its old worker cannot send',async()=>{
 const db=await database();try{
  const a=await begin(db);await prepare(db,a.attemptId);await expire(db,a.attemptId);
  const b=await begin(db,{dados:{nome:'Corrigido'}});
  assert.equal(b.revision,2);assert.deepEqual(b.changedFields,['dados.nome']);
  await assert.rejects(sending(db,a.attemptId),/COMPLETION_ATTEMPT_EXPIRED/);
  await prepare(db,b.attemptId,payload('new'));
  assert.equal((await attempt(db,a.attemptId)).email_snapshot.snapshotHash,'same');
  assert.equal((await job(db)).payload.snapshotHash,'new');
 }finally{await db.close();}
});

test('timeout, abandoned send and lost sending reply never authorize another POST',async()=>{
 const db=await database();try{
  const a=await begin(db);await prepare(db,a.attemptId);await sending(db,a.attemptId);
  await outcome(db,a.attemptId,'not_sent');
  assert.equal((await attempt(db,a.attemptId)).state,'sending');
  await expire(db,a.attemptId);
  assert.equal((await begin(db)).code,'COMPLETION_RESULT_UNCERTAIN');
  assert.equal((await begin(db,{dados:{nome:'Alterado'}})).code,'COMPLETION_RESULT_UNCERTAIN');
  assert.equal((await attempt(db,a.attemptId)).state,'uncertain');
 }finally{await db.close();}
});

test('confirmed rejection permits a revision without losing prior recipient or documents',async()=>{
 const db=await database();try{
  const a=await begin(db);await prepare(db,a.attemptId);await sending(db,a.attemptId);await outcome(db,a.attemptId,'uncertain',{error:'ERP negative reply'});
  await assert.rejects(db.query('SELECT resolve_internal_completion_rejection($1,$2,$3)',[key,owner,{}]),/EVIDENCE_REQUIRED/);
  await db.query('SELECT resolve_internal_completion_rejection($1,$2,$3)',[key,owner,{operationKey:key,attemptId:a.attemptId,noCreationConfirmed:true,reference:'ERP transaction audit TEST',reviewedBy:'admin-test'}]);
  const b=await begin(db,{dados:{nome:'Titular corrigido'}});await prepare(db,b.attemptId,payload('changed'));
  assert.equal(b.revision,2);assert.equal((await attempt(db,a.attemptId)).state,'rejected');
  assert.equal((await attempt(db,a.attemptId)).email_snapshot.snapshotHash,'same');
  assert.ok((await attempt(db,b.attemptId)).changed_fields.includes('email.snapshotHash'));
  await assert.rejects(outcome(db,a.attemptId,'erp_confirmed',{success:true}),/INVALID_TRANSITION/);
 }finally{await db.close();}
});

test('canonical confirmation releases only this revision, replay never changes recipient',async()=>{
 const db=await database();try{
  const a=await begin(db);await prepare(db,a.attemptId);await sending(db,a.attemptId);
  const response={success:true,completionAttemptId:a.attemptId,data:{dados:{codigo:42}}};
  await outcome(db,a.attemptId,'erp_confirmed',response);
  await assert.rejects(outcome(db,a.attemptId,'confirmed',response),/CANONICAL_CONFIRMATION_REQUIRED/);
  await db.query("UPDATE cadastros SET status='enviado',erp_response=$1 WHERE id=$2",[{...response,completionAttemptId:'wrong-attempt'},cadastro]);
  assert.equal((await job(db)).status,'awaiting_erp');
  await db.query("UPDATE cadastros SET erp_response=$1 WHERE id=$2",[response,cadastro]);
  assert.equal((await job(db)).status,'pending');
  await outcome(db,a.attemptId,'confirmed',{...response,canonicalSync:{ok:true,cadastro_id:cadastro}});
  const replay=await begin(db,{titularEmail:'different@example.test'});
  assert.equal(replay.action,'replay');assert.equal(replay.response.canonicalSync.ok,true);
  assert.equal((await job(db)).payload.email,'titular@example.test');
  await assert.rejects(prepare(db,a.attemptId,payload('other')),/ATTEMPT_EXPIRED/);
 }finally{await db.close();}
});

test('no-email flows are guarded and cannot confirm without canonical ERP persistence',async()=>{
 const db=await database();try{
  const a=await begin(db);await prepare(db,a.attemptId,{internalCompletion:true,emailSkipped:true});await sending(db,a.attemptId);
  const response={success:true,completionAttemptId:a.attemptId};
  await outcome(db,a.attemptId,'erp_confirmed',response);
  await assert.rejects(outcome(db,a.attemptId,'confirmed',response),/CANONICAL_CONFIRMATION_REQUIRED/);
  await db.query("UPDATE cadastros SET status='enviado',erp_response=$1 WHERE id=$2",[response,cadastro]);
  await outcome(db,a.attemptId,'confirmed',response);
  assert.equal((await job(db)).status,'skipped');
 }finally{await db.close();}
});

test('dependent inclusion uses the same guard and canonical log transaction',async()=>{
 const db=await database();try{
  const operation=`dependentes:${owner}:test`;
  const a=await begin(db,{},operation);await prepare(db,a.attemptId);await sending(db,a.attemptId);
  await outcome(db,a.attemptId,'erp_confirmed',{success:true});
  await db.query('INSERT INTO api_logs VALUES ($1,$2,$3)',['erp-novo-dependente',true,{completion_operation_key:operation,completion_attempt_id:a.attemptId}]);
  await outcome(db,a.attemptId,'confirmed',{success:true,data:{dados:{dependentes:[{codigo:10}]}}});
  assert.equal((await begin(db,{},operation)).action,'replay');
 }finally{await db.close();}
});

test('legacy awaiting jobs require explicit evidence; clients cannot access attempt RPCs',async()=>{
 const db=await database();try{
  const legacy=(await db.query('SELECT prepare_internal_completion_email($1,$2,$3) AS id',[key,owner,payload()])).rows[0].id;
  assert.equal((await begin(db)).code,'COMPLETION_LEGACY_REVIEW_REQUIRED');
  await db.query('SELECT resolve_internal_completion_rejection($1,$2,$3)',[key,owner,{operationKey:key,jobId:legacy,noCreationConfirmed:true,reference:'ERP review TEST',reviewedBy:'admin-test'}]);
  const a=await begin(db);assert.equal(a.revision,2);await prepare(db,a.attemptId,payload('new'));
  for(const signature of ['begin_internal_completion_attempt(text,uuid,jsonb)','prepare_internal_attempt_email(uuid,jsonb)','mark_internal_completion_sending(uuid)','record_internal_completion_outcome(uuid,text,jsonb,text)','resolve_internal_completion_rejection(text,uuid,jsonb)']) {
   assert.equal((await db.query("SELECT has_function_privilege('authenticated',$1,'EXECUTE') AS allowed",[signature])).rows[0].allowed,false);
  }
 }finally{await db.close();}
});

test('authenticated PATCH and rolled-back transactions cannot release the new snapshot',async()=>{
 const db=await database();try{
  const a=await begin(db);await prepare(db,a.attemptId);await sending(db,a.attemptId);
  const response={success:true,completionAttemptId:a.attemptId};await outcome(db,a.attemptId,'erp_confirmed',response);
  await db.query("SELECT set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'authenticated'})]);
  await db.query("UPDATE cadastros SET status='enviado',erp_response=$1 WHERE id=$2",[response,cadastro]);
  assert.equal((await job(db)).status,'awaiting_erp');
  assert.equal((await attempt(db,a.attemptId)).canonical_confirmed_at,null);
  await db.query("SELECT set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'service_role'})]);
  await db.exec('BEGIN');
  await db.query('UPDATE cadastros SET erp_response=$1 WHERE id=$2',[response,cadastro]);
  await db.exec('ROLLBACK');
  assert.equal((await job(db)).status,'awaiting_erp');
  assert.equal((await attempt(db,a.attemptId)).canonical_confirmed_at,null);
 }finally{await db.close();}
});

test('administrative rejection cannot reopen a known completed legacy no-email operation',async()=>{
 const db=await database();try{
  const legacy=(await db.query('SELECT skip_internal_completion_email($1,$2) AS id',[key,owner])).rows[0].id;
  await db.query("UPDATE cadastros SET status='enviado',erp_response=$1 WHERE id=$2",[{success:true},cadastro]);
  await assert.rejects(db.query('SELECT resolve_internal_completion_rejection($1,$2,$3)',[key,owner,{operationKey:key,jobId:legacy,noCreationConfirmed:true,reference:'incorrect review',reviewedBy:'admin-test'}]),/COMPLETION_ALREADY_CONFIRMED/);
  assert.equal((await job(db)).status,'skipped');
 }finally{await db.close();}
});

test('persistence failures preserve ERP response and do not downgrade confirmed result',async()=>{
 const db=await database();try{
  const a=await begin(db);await prepare(db,a.attemptId);await sending(db,a.attemptId);
  const response={success:true,data:{dados:{codigo:42}},completionAttemptId:a.attemptId};
  await outcome(db,a.attemptId,'erp_confirmed',response);
  await db.query('SELECT record_internal_completion_outcome($1,$2,$3,$4)',[a.attemptId,'uncertain',null,'canonical write failed']);
  const saved=await attempt(db,a.attemptId);
  assert.equal(saved.state,'erp_confirmed');assert.deepEqual(saved.response_body,response);
  assert.equal(saved.last_error,'canonical write failed');
 }finally{await db.close();}
});

test('legacy conflict preserves the original ERP reason and job reference without authorizing a send',async()=>{
 const db=await database();try{
  const id=(await db.query('SELECT prepare_internal_completion_email($1,$2,$3) AS id',[key,owner,payload()])).rows[0].id;
  const reason='Usuário já possui um pré-cadastro no sistema.';
  await db.query('UPDATE contract_delivery_jobs SET last_error=$1 WHERE id=$2',[`ERP_NOT_CONFIRMED:${reason}`,id]);
  // A later preflight failure must not hide the recorded ERP response.
  await db.query('UPDATE cadastros SET erp_response=$1 WHERE id=$2',[{error:'Consulta ao ERP indisponível',code:'ERP_PREFLIGHT_UNAVAILABLE'},cadastro]);
  assert.deepEqual(await begin(db),{code:'COMPLETION_LEGACY_REVIEW_REQUIRED',jobId:id,previousError:reason});
  assert.equal((await db.query('SELECT count(*)::int AS total FROM internal_completion_attempts')).rows[0].total,0);
  assert.equal((await job(db)).status,'awaiting_erp');
  const conflict=(await db.query('SELECT begin_internal_completion_attempt($1,$2,$3) AS result',[key,'00000000-0000-4000-8000-000000000099',{}])).rows[0].result;
  assert.deepEqual(conflict,{code:'COMPLETION_OWNER_CONFLICT'});
 }finally{await db.close();}
});

test('legacy no-email decision preserves the cadastro error; unknown errors remain unknown',async()=>{
 const db=await database();try{
  const id=(await db.query('SELECT skip_internal_completion_email($1,$2) AS id',[key,owner])).rows[0].id;
  assert.deepEqual(await begin(db),{code:'COMPLETION_LEGACY_REVIEW_REQUIRED',jobId:id,previousError:null});
  await db.query('UPDATE cadastros SET erp_response=$1 WHERE id=$2',[{error:'Recusa registrada pelo ERP'},cadastro]);
  assert.equal((await begin(db)).previousError,'Recusa registrada pelo ERP');
  assert.equal((await job(db)).status,'skipped');
 }finally{await db.close();}
});

test('uncertain attempts retain their original refusal on reopening, without interpreting it as rollback',async()=>{
 const db=await database();try{
  const a=await begin(db);await sending(db,a.attemptId);
  const reason='CEP do endereço do responsável financeiro inválido.';
  await outcome(db,a.attemptId,'uncertain',{error:reason,details:{codigo:3,dados:null}});
  assert.deepEqual(await begin(db),{code:'COMPLETION_RESULT_UNCERTAIN',attemptId:a.attemptId,previousError:reason});
  assert.equal((await attempt(db,a.attemptId)).state,'uncertain');
  await assert.rejects(sending(db,a.attemptId),/ATTEMPT_EXPIRED/);
 }finally{await db.close();}
});

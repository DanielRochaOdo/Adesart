import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { CadastroOperationError } from './cadastroOperationError.ts';

const cases=JSON.parse(readFileSync(new URL('../../contracts/business-rules/completion-error.cases.json',import.meta.url),'utf8'));
for(const scenario of cases) test(`Web/iOS preserves canonical decision: ${scenario.code}`,()=>{
 const body={...scenario,completionAttemptId:'attempt-test'};
 const response=new Response(JSON.stringify(body),{status:409,headers:{'sb-request-id':'request-test'}});
 const error=new CadastroOperationError(response,body);
 assert.ok(error.message.startsWith(scenario.error));
 assert.ok(error.message.includes('attempt-test'));
 assert.equal(error.code,scenario.code);assert.equal(error.status,409);
 assert.equal(error.requestId,'request-test');assert.equal(error.responseBody,body);
});

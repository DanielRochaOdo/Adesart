import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cadastroSendResult } from './cadastroSendResult.ts';

const cases = JSON.parse(readFileSync(new URL('../../contracts/business-rules/cadastro-send-result.cases.json', import.meta.url), 'utf8'));
for (const scenario of cases) {
  test(scenario.name, () => {
    const result = cadastroSendResult('cadastro-test', scenario.response, scenario.hasAttachment);
    assert.equal(result.persisted, scenario.persisted);
    assert.equal(result.attachmentQueued, scenario.attachmentQueued);
    assert.equal(result.complete, scenario.persisted && (!scenario.hasAttachment || scenario.attachmentQueued) && (scenario.response.welcomeDelivery?.status === 'skipped' || scenario.response.welcomeDelivery?.queued !== false));
    if (scenario.messageContains) assert.ok(result.message.includes(scenario.messageContains));
    if (!result.complete) assert.match(result.message, /[Nn]ao reenvie/);
    if (scenario.response.canonicalSync?.error) assert.ok(result.message.includes(scenario.response.canonicalSync.error));
  });
}

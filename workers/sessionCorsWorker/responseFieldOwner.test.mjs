import test from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';

import {
  SESSION_ID, SLUG, createMemoryKv, createSessionEnv, fetchWorker, login, makeRequest, readJson, uploadJson, withoutNonceLimit,
} from './sessionWorkerRuntimeFixture.mjs';

const QUESTION = `0x${'ab'.repeat(32)}`;
const CONTEXT = `0x${'aa'.repeat(32)}`;
const b64 = (length, fill) => Buffer.alloc(length, fill).toString('base64');

const setup = async () => {
  const made = createSessionEnv({ configOverrides: { responseFieldEncryption: { mode: 'optional', version: 1 } } });
  Object.assign(made.env, { CE_STORAGE_ENVELOPE_KEK: 'nonsecret-test-key-material', CE_STORAGE_AUDIT_KV: createMemoryKv() });
  withoutNonceLimit(made.env);
  const adminToken = await login({ env: made.env, wallet: made.admin });
  const question = await uploadJson({ env: made.env, token: adminToken, resource: 'questions', data: JSON.stringify({
    id: QUESTION, type: 'binary', prompt: 'A statement', sessionSlug: SLUG, sessionId: SESSION_ID, options: ['Agree', 'Unsure', 'Disagree'],
  }) });
  assert.equal(question.status, 200, JSON.stringify(question.body));
  return { ...made, adminToken };
};
const keyCall = async (env, token, action, body) => readJson(await fetchWorker(makeRequest(`/storage/response-field-key/${action}`, {
  method: 'POST', token, body,
}), env));
// A "Me + admin" field as the browser stores it: its own self recipient and one the Worker wrapped for its author.
const lockedField = async (env, token) => {
  const wrapped = await keyCall(env, token, 'wrap', { key: Buffer.alloc(32, 7).toString('base64url'), audience: 'self_admin', context: CONTEXT });
  assert.equal(wrapped.status, 200, JSON.stringify(wrapped.body));
  const envelope = JSON.stringify({
    v: 1, cipher: 'aes-gcm-256', iv: b64(12, 1), ciphertext: b64(16, 2),
    aad: { context: CONTEXT, chainId: null, surveyId: null, qId: QUESTION, fieldKey: 'answer' },
    recipients: [{ type: 'self-eip712-v1', wrap_iv: b64(12, 3), wrapped_cek: b64(48, 4) }, wrapped.body.recipient],
    commitments: { keccak256: `0x${'cd'.repeat(32)}` },
  });
  return { field: { value: '*', encrypted: true, encryptedPortion: envelope }, recipient: wrapped.body.recipient };
};
const answerOf = (wallet, answer) => ({
  questionID: QUESTION, sessionSlug: SLUG, sessionId: SESSION_ID, answer, additional: { value: '' }, responder: wallet.address,
});

test('an answer carrying a field another account encrypted is refused; the author\'s own fields are kept', async () => {
  const { env, adminToken } = await setup();
  const alice = Wallet.createRandom();
  const bob = Wallet.createRandom();
  const aliceToken = await login({ env, wallet: alice });
  const bobToken = await login({ env, wallet: bob });
  const alices = await lockedField(env, aliceToken);
  const stored = await uploadJson({ env, token: aliceToken, resource: 'responses', data: JSON.stringify(answerOf(alice, alices.field)) });
  assert.equal(stored.status, 200, JSON.stringify(stored.body));

  // Bob copies Alice's stored field, blind, as his own answer, alone or in a bundle, in any place
  // and shape a reader takes an envelope from.
  const envelope = alices.field.encryptedPortion;
  const plain = { value: 'Agree' };
  const escaped = envelope.replace('"worker-response-field-v1"', '"\\u0077orker-response-field-v1"');
  assert.notEqual(escaped, envelope);
  for (const data of [
    answerOf(bob, alices.field),
    { responses: [answerOf(bob, alices.field)] },
    { ...answerOf(bob, plain), importanceEncrypted: envelope },
    { ...answerOf(bob, plain), convictionEncrypted: envelope },
    answerOf(bob, { value: null, locked: true, encryptedPortion: JSON.parse(envelope) }),
    answerOf(bob, { value: null, envelope }),
    answerOf(bob, { value: null, ...JSON.parse(envelope) }),
    answerOf(bob, { ...alices.field, encryptedPortion: escaped }),
  ]) {
    const copied = await uploadJson({ env, token: bobToken, resource: 'responses', data: JSON.stringify(data) });
    assert.equal(copied.status, 403, JSON.stringify(copied.body));
    assert.equal(copied.body.reason, 'response_field_owner_mismatch');
  }
  // The key the copy carries is Alice's, and the admin can open it: stored under Bob, it would read as his answer.
  assert.equal((await keyCall(env, adminToken, 'unwrap', { recipient: alices.recipient, context: CONTEXT })).status, 200);

  const bobs = await lockedField(env, bobToken);
  const own = await uploadJson({ env, token: bobToken, resource: 'responses', data: JSON.stringify(answerOf(bob, bobs.field)) });
  assert.equal(own.status, 200, JSON.stringify(own.body));
});

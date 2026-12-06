import assert from 'node:assert/strict';
import test from 'node:test';

import { Wallet } from 'ethers';
import { SESSION_ID, SLUG, createSessionEnv, login, uploadJson } from './sessionWorkerRuntimeFixture.mjs';
import { readResponderHasAnswered } from './sessionWriteCoordinator.js';

// Whether someone has answered, as the Session Agent reads it: from the counts
// their own receipt store keeps as each answer is stored, whatever the route.
const session = { sessionId: SESSION_ID, sessionSlug: SLUG };
const answer = (questionID) => ({ questionID, answer: { value: 'Agree', encrypted: false }, ...session });

const setup = async () => {
  const { admin, env } = createSessionEnv();
  const adminToken = await login({ env, wallet: admin });
  for (const id of ['q-0', 'q-1']) {
    const stored = await uploadJson({ env, token: adminToken, resource: 'questions', data: { id, type: 'binary', prompt: `Agree with ${id}?`, ...session } });
    assert.equal(stored.status, 200, JSON.stringify(stored.body));
  }
  const person = async () => {
    const wallet = Wallet.createRandom();
    return { address: wallet.address, token: await login({ env, wallet }) };
  };
  const answered = (address, slug = SLUG) => readResponderHasAnswered({ env, slug, responder: address });
  return { env, person, answered };
};

test('someone has answered once an answer of theirs is stored, alone or in a survey, and only in that session', async () => {
  const { env, person, answered } = await setup();
  const one = await person();
  const survey = await person();
  const none = await person();
  assert.deepEqual(await Promise.all([one, survey, none].map(({ address }) => answered(address))), [false, false, false]);
  assert.equal((await uploadJson({ env, token: one.token, resource: 'responses', data: answer('q-0') })).status, 200);
  const bundle = { surveyID: 's-1', ...session, responses: [answer('q-0'), answer('q-1')] };
  assert.equal((await uploadJson({ env, token: survey.token, resource: 'responses', data: bundle })).status, 200);
  // Read by the address in any case, as the sign-in gives it.
  assert.deepEqual(
    await Promise.all([one.address.toLowerCase(), survey.address.toUpperCase().replace('0X', '0x'), none.address].map((address) => answered(address))),
    [true, true, false],
  );
  assert.equal(await answered(one.address, 'another-session'), false);
});

test('whether someone has answered is unknown, never false, when it can’t be read', async () => {
  const { env, person } = await setup();
  const { address } = await person();
  assert.equal(await readResponderHasAnswered({ env: { ...env, CE_SESSION_COORDINATOR: undefined }, slug: SLUG, responder: address }), null);
  const broken = { idFromName: (name) => name, get: () => ({ fetch: async () => { throw new Error('overloaded'); } }) };
  assert.equal(await readResponderHasAnswered({ env: { ...env, CE_SESSION_COORDINATOR: broken }, slug: SLUG, responder: address }), null);
  assert.equal(await readResponderHasAnswered({ env, slug: SLUG, responder: '' }), null);
});

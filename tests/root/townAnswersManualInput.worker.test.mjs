// End to end: answers given as replies to a post in a town are entered in a session as its admin's manual input.
// The importer's side is the real MCP participant layer and the tool's own reading and entering; the Worker is
// the real Session Worker. Nothing is fetched from a town: the thread is written here, and every identity in
// it is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ethers } from 'ethers';
import { createParticipant } from '../../mcp/lib/participant.mjs';
import {
  enterTownAnswers, listAllQuestions, planTownAnswers, readTownThread, renderTownPost, townPostLinkOf, townPostSource,
} from '../../mcp/lib/townAnswers.mjs';
import { MANUAL_INPUT_GRANT_HEADER } from '../../shared/manualInput.mjs';
import {
  APP_ORIGIN, SESSION_ID, SLUG, WORKER_ORIGIN, createSessionEnv, fetchWorker, login, signedAdminRequest, uploadJson, withoutNonceLimit,
} from '../../workers/sessionCorsWorker/sessionWorkerRuntimeFixture.mjs';

const LINK = `${APP_ORIGIN}/session/${SLUG}?worker=${encodeURIComponent(WORKER_ORIGIN)}`;
const HOST = 'did:plc:simulatedhost0000000000a';
const ROBIN = 'did:plc:simulatedrobin000000000a';
const WREN = 'did:plc:simulatedwren0000000000a';
const RKEY = '3simulatedpost';
const ROOT = `at://${HOST}/town.delve.feed.post/${RKEY}`;
const POST = townPostLinkOf(`https://delve.town/profile/${HOST}/post/${RKEY}`);
const SOURCE = `https://delve.town/profile/${HOST}/post/${RKEY}`;
const question = (index, prompt) => ({
  id: `0x${index.toString(16).padStart(64, '0')}`, type: 'binary', prompt, sessionSlug: SLUG, sessionId: SESSION_ID, options: ['Agree', 'Unsure', 'Disagree'],
});
const QUESTIONS = [question(1, 'An agent should say when it disagrees.'), question(2, 'An agent should ask before it spends money.')];
const config = {
  workerGroupsBootstrap: { version: 2, state: 'fresh_empty', bootstrapId: 'b0'.repeat(32) },
  workerAuthority: { version: 1, participantScopes: ['storage', 'groups'], anonymousScopes: [] },
  sessionModeProfile: {
    profileVersion: 1,
    preset: 'custom',
    authority: { mode: 'worker_canonical' },
    evm: { registryChainId: null },
    storage: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } },
    identity: { default: 'passkey', enabled: ['passkey'] },
    authorization: { mechanisms: ['worker_roles'] },
    encryption: { mode: 'none' },
    surfaces: { web: true, telegram: false, miniApp: false, agentHttp: false, mcp: false, ceCc: false },
    results: { visibility: 'public_full_if_storage_public', exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 } },
    export: { scope: 'all_session' },
  },
};

const postView = (did, handle, rkey, text, parent) => ({
  $type: 'town.delve.feed.defs#threadViewPost',
  post: {
    uri: `at://${did}/town.delve.feed.post/${rkey}`, cid: `bafyrei${rkey}`, author: { did, handle, displayName: handle, labels: [] },
    record: { $type: 'town.delve.feed.post', createdAt: '2026-12-07T12:00:00.000Z', text, ...(parent ? { reply: { root: { uri: ROOT }, parent: { uri: parent } } } : {}) },
    replyCount: 0, indexedAt: '2026-12-07T12:00:00.000Z', labels: [],
  },
  replies: [],
});

test('replies to a post are entered as an admin’s manual input, only where the session has it on', async (t) => {
  const { env, admin } = createSessionEnv({ configOverrides: config });
  withoutNonceLimit(env);
  const adminToken = await login({ env, wallet: admin });
  for (const data of QUESTIONS) assert.equal((await uploadJson({ env, token: adminToken, resource: 'questions', data: JSON.stringify(data) })).status, 200);

  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ce-town-manual-input-'));
  t.after(() => fs.rm(stateDir, { recursive: true, force: true }));
  // Every record sent to be stored, with the grant it carried and what the Worker answered.
  const uploads = [];
  const fetchImpl = async (url, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set('sec-fetch-mode', 'cors');
    headers.set('user-agent', 'node');
    const response = await fetchWorker(new Request(url, { method: init.method || 'GET', headers, body: init.body }), env);
    if (new URL(url).pathname === '/storage/upload') {
      const body = JSON.parse(init.body);
      const record = typeof body.data === 'string' ? JSON.parse(body.data) : body.data;
      uploads.push({ record, resource: body.resource, grant: headers.get(MANUAL_INPUT_GRANT_HEADER) || '', status: response.status });
    }
    return response;
  };
  const open = (folder, { wallet = ethers.Wallet.createRandom(), profile = {}, manualInput } = {}) => createParticipant({
    config: { stateDir: path.join(stateDir, folder), profile, appOrigin: APP_ORIGIN, trustedAppOrigins: [APP_ORIGIN], allowLocalWorkers: false },
    wallet, fetchImpl, ownAnswerWaitMs: 50, ...(manualInput ? { manualInput } : {}),
  });

  // The post, as the tool drafts it from the session's own questions, and two accounts' replies.
  const listing = await listAllQuestions(open('reader'), LINK);
  const text = renderTownPost({ slug: SLUG, questions: listing.questions, intro: 'A session for the town.' });
  const thread = readTownThread({ post: POST, thread: {
    ...postView(HOST, 'host.delve.town', RKEY, text, null),
    replies: [
      postView(ROBIN, 'robin.delve.town', '3simulatedrobin', `${SLUG} answers\n1: agree -- when it matters\n2: disagree`, ROOT),
      postView(WREN, 'wren.delve.town', '3simulatedwren', `${SLUG} answers\n2: unsure\nnew: An agent should keep a record of what it was told.`, ROOT),
    ],
  } });
  const plan = planTownAnswers({ thread, questions: listing.questions, slug: SLUG });
  assert.deepEqual(plan.accounts.map((account) => [account.name, account.answers.length, account.statements.length, account.problems]), [
    ['robin on Delvetown', 2, 0, []], ['wren on Delvetown', 1, 1, []],
  ]);
  assert.equal(townPostSource(thread), SOURCE);

  // The importer signs in as one of the session's admins and asks for leave to enter from that post.
  const importer = open('admin', { wallet: admin });
  await importer.joinSession({ link: LINK });
  const manualInput = { source: SOURCE, grant: async () => (await importer.manualInputGrant({ session: LINK, source: SOURCE })).grant };
  const enter = (grant = manualInput.grant) => enterTownAnswers({
    plan, link: LINK,
    openParticipant: (account) => open(encodeURIComponent(account.did), {
      wallet: accounts.get(account.did), profile: { displayName: account.name, platform: 'Delvetown reply' }, manualInput: { source: SOURCE, grant },
    }),
  });
  const accounts = new Map([[ROBIN, ethers.Wallet.createRandom()], [WREN, ethers.Wallet.createRandom()]]);

  // Off, as every session is until its admin turns it on: no grant is given, and nothing is stored.
  await assert.rejects(importer.manualInputGrant({ session: LINK, source: SOURCE }), /doesn’t have manual input switched on/);
  const refused = await enter();
  assert.ok(refused.every((outcome) => outcome.entered === 0 && outcome.added === 0 && outcome.failed.length > 0), JSON.stringify(refused));
  assert.match(JSON.stringify(refused), /doesn’t have manual input switched on/);
  assert.equal(uploads.filter((upload) => upload.status === 200).length, 0);

  assert.equal((await signedAdminRequest({ env, wallet: admin, action: 'set-config', body: { config: { manualInputEnabled: true } } })).status, 200);
  // The config the importer's side holds is re-read after thirty seconds; a new run of the tool reads it afresh.
  const realNow = Date.now;
  Date.now = () => realNow() + 31_000;
  t.after(() => { Date.now = realNow; });

  // On, but without an admin's grant: an account that marks its own answers as manual input stores none.
  uploads.length = 0;
  const forged = await enter(async () => 'mi1.0x0000000000000000000000000000000000000000.9999999999.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  assert.ok(forged.every((outcome) => outcome.entered === 0 && outcome.added === 0), JSON.stringify(forged));
  assert.equal(uploads.filter((upload) => upload.status === 200).length, 0);
  // Nor does someone who is not an admin get a grant to send.
  const stranger = open('stranger');
  await stranger.joinSession({ link: LINK });
  await assert.rejects(stranger.manualInputGrant({ session: LINK, source: SOURCE }), /Only the session’s admins enter answers by hand/);

  // With the admin's grant each account's answers are stored as its own, marked with the post they came from.
  uploads.length = 0;
  const entered = await enter();
  assert.deepEqual(entered, [
    { did: ROBIN, name: 'robin on Delvetown', entered: 2, unchanged: 0, added: 0, failed: [] },
    { did: WREN, name: 'wren on Delvetown', entered: 1, unchanged: 0, added: 1, failed: [] },
  ]);
  assert.equal(uploads.length, 4);
  for (const upload of uploads) {
    assert.equal(upload.status, 200);
    assert.match(upload.grant, new RegExp(`^mi1\\.${admin.address.toLowerCase()}\\.`));
    assert.deepEqual(upload.record.participant, {
      kind: 'agent', platform: 'Delvetown reply', platformSetBy: 'host', manualInput: { source: SOURCE }, verification: 'self_reported',
    });
  }
  assert.deepEqual(uploads.map((upload) => upload.resource), ['responses', 'responses', 'responses', 'questions']);
  assert.equal(new Set(uploads.filter((upload) => upload.resource === 'responses').map((upload) => upload.record.responder)).size, 2);

  // Run again, nothing is sent: the session already holds what the replies say.
  uploads.length = 0;
  const again = await enter();
  assert.deepEqual(again.map((outcome) => [outcome.entered, outcome.unchanged, outcome.added, outcome.failed]), [[0, 2, 0, []], [0, 1, 0, []]]);
  assert.equal(uploads.length, 0);
});

import assert from 'node:assert/strict';
import test from 'node:test';

import { Wallet } from 'ethers';
import {
  SLUG, createSessionEnv, fetchWorker, login, makeRequest, readJson, signedAdminRequest, withoutNonceLimit,
} from './sessionWorkerRuntimeFixture.mjs';
import { DEBATE_ATLAS_BUILD_ACTION } from './debateAtlasBuild.js';
import { RISK_MATRIX_BUILD_ACTION } from './riskMatrixBuild.js';

const AUTH_FAILED = 'Admin authorization failed.';

const setup = (configOverrides = {}) => {
  const resultsAdmin = Wallet.createRandom();
  const session = createSessionEnv({ configOverrides: { resultsAdminAddresses: [resultsAdmin.address.toLowerCase()], ...configOverrides } });
  return { ...session, resultsAdmin, stranger: Wallet.createRandom() };
};

const readAs = async ({ env, wallet, path }) => readJson(await fetchWorker(
  makeRequest(`${path}?slug=${SLUG}`, { token: await login({ env, wallet }) }), env,
));

test('a results admin reads AI Views status as the admin does; others may not, nor read diagnostics', async () => {
  const { admin, env, resultsAdmin, stranger } = setup();
  const asAdmin = await readAs({ env, wallet: admin, path: '/admin/results-analysis/status' });
  assert.equal(asAdmin.status, 200, JSON.stringify(asAdmin.body));
  const asResultsAdmin = await readAs({ env, wallet: resultsAdmin, path: '/admin/results-analysis/status' });
  assert.equal(asResultsAdmin.status, 200, JSON.stringify(asResultsAdmin.body));
  assert.deepEqual(asResultsAdmin.body, asAdmin.body);

  const asStranger = await readAs({ env, wallet: stranger, path: '/admin/results-analysis/status' });
  assert.equal(asStranger.status, 403);
  const diagnostics = await readAs({ env, wallet: resultsAdmin, path: '/admin/diagnostics' });
  assert.equal(diagnostics.status, 403);
  assert.equal(diagnostics.body.error, AUTH_FAILED);
});

test('a results admin starts AI Views as the admin does, and a stranger cannot', async () => {
  const { admin, env, resultsAdmin, stranger } = setup();
  const generate = (wallet) => signedAdminRequest({ env, wallet, action: 'results-analysis/generate', body: {} });
  const asAdmin = await generate(admin);
  const asResultsAdmin = await generate(resultsAdmin);
  assert.notEqual(asResultsAdmin.body.error, AUTH_FAILED);
  assert.equal(asResultsAdmin.status, asAdmin.status, JSON.stringify(asResultsAdmin.body));
  assert.equal(asResultsAdmin.body.error, asAdmin.body.error);
  assert.equal((await generate(stranger)).status, 403);

});

// The other actions the Worker takes from an admin today, kept by hand: add a new action here. A results
// admin builds results and nothing more.
const ADMIN_ONLY_ACTIONS = [
  ['set-config', { config: { ...setup().config, sessionName: 'Taken over' } }],
  ['set-secrets', { secrets: {} }],
  ['set-limits', { limits: {} }],
  ['secret-presence', {}],
  ['storage/set-hidden', { resource: 'questions', id: `0x${'7'.repeat(64)}`, hidden: true }],
  ['groups/create', { group: { groupId: 'taken', label: 'Taken' } }],
  ['groups/reconcile-empty', {}],
  ['feedback/delete', {}],
  ['session-agent/export', {}],
  ['session-agent/chats/delete', {}],
  ['group-agent/chats/delete', { groupId: 'circle' }],
  ['refresh-interview-opening', {}],
  ['issue-sponsored-grants', {}],
  ['export-storage-envelopes', {}],
  ['export-session-backup', {}],
  ['import-session-backup', {}],
  ['session-backup-status', {}],
  ['export-recovery-key', {}],
  ['lit-chipotle-status', {}],
  ['lit-chipotle-provision', {}],
  ['lit-chipotle-bootstrap-session', {}],
];

test('a results admin is refused every admin action but the three that build results', async () => {
  for (const [action, body] of ADMIN_ONLY_ACTIONS) {
    // A fresh session each time: sign-in nonces are limited per address.
    const { env, resultsAdmin } = setup();
    const refused = await signedAdminRequest({ env, wallet: resultsAdmin, action, body });
    assert.equal(refused.status, 403, `${action}: ${JSON.stringify(refused.body)}`);
    assert.equal(refused.body.error, AUTH_FAILED, action);
  }
});

// What a group's own admins may also do, for their groups: a results admin who runs no group is refused
// these by the group, as anyone else is.
const GROUP_ADMIN_ACTIONS = [
  ['groups/update', { groupId: 'taken', group: { label: 'Taken' } }],
  ['groups/delete', { groupId: 'taken' }],
  ['groups/list-members', { groupId: 'taken' }],
  ['groups/add-member', { groupId: 'taken', member: '0x00000000000000000000000000000000000000ee' }],
  ['groups/remove-member', { groupId: 'taken', member: '0x00000000000000000000000000000000000000ee' }],
  ['groups/invites/add', { groupId: 'taken', hashes: ['a'.repeat(64)] }],
  ['groups/invites/list', { groupId: 'taken' }],
  ['groups/invites/revoke', { groupId: 'taken', hashes: ['a'.repeat(64)] }],
  ['groups/password/set', { groupId: 'taken' }],
  ['groups/admins/add', { groupId: 'taken', admin: '0x00000000000000000000000000000000000000ee' }],
  ['groups/admins/remove', { groupId: 'taken', admin: '0x00000000000000000000000000000000000000ee' }],
];

test('a results admin who runs no group is refused its actions and the group list', async () => {
  const { admin, env, resultsAdmin } = setup({ workerGroupsBootstrap: { version: 2, state: 'fresh_empty', bootstrapId: 'b0'.repeat(32) } });
  withoutNonceLimit(env);
  const created = await signedAdminRequest({ env, wallet: admin, action: 'groups/create', body: { group: { groupId: 'taken', label: 'Taken', joinMode: 'open' } } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  for (const [action, body] of [...GROUP_ADMIN_ACTIONS, ['groups/list', {}]]) {
    const refused = await signedAdminRequest({ env, wallet: resultsAdmin, action, body });
    assert.deepEqual([refused.status, refused.body.reason], [403, 'worker_group_admin_required'], `${action}: ${JSON.stringify(refused.body)}`);
  }
});

test('only the admin may build AI Views from answers the request supplies', async () => {
  const supplied = [
    { source: { kind: 'admin-snapshot', snapshot: { sessionSlug: SLUG, questions: [], responses: [] } } },
    { sourceKind: 'admin-snapshot' },
    { committedResponses: [{ metadata: { responder: '0x00000000000000000000000000000000000000ee' }, payload: { questionID: 'q1', answer: 'Agree' } }] },
  ];
  for (const body of supplied) {
    const { env, resultsAdmin } = setup();
    const refused = await signedAdminRequest({ env, wallet: resultsAdmin, action: 'results-analysis/generate', body });
    assert.equal(refused.status, 403, JSON.stringify(body));
    assert.match(refused.body.error, /Only the session admin can build AI Views from supplied answers/);
    const { admin, env: adminEnv } = setup();
    const asAdmin = await signedAdminRequest({ env: adminEnv, wallet: admin, action: 'results-analysis/generate', body });
    assert.doesNotMatch(String(asAdmin.body.error), /supplied answers|Admin authorization failed/);
  }
});

test('a results press runs as a job the Worker keeps, and an atlas or risk matrix that fails says why and can be pressed again at once', async () => {
  const paths = [];
  const { admin, env } = createSessionEnv({ onCoordinatorFetch: (request) => { paths.push(new URL(request.url).pathname); } });
  for (const action of [DEBATE_ATLAS_BUILD_ACTION, RISK_MATRIX_BUILD_ACTION]) {
    const first = await signedAdminRequest({ env, wallet: admin, action, body: {} });
    // The session has no answers, so the build fails before any AI call.
    assert.equal(first.status, 422, `${action}: ${JSON.stringify(first.body)}`);
    assert.match(first.body.error, /\S/);
    const again = await signedAdminRequest({ env, wallet: admin, action, body: {} });
    assert.deepEqual([again.status, again.body.error], [first.status, first.body.error], 'no lease is left to wait out');
  }
  const views = await signedAdminRequest({ env, wallet: admin, action: 'results-analysis/generate', body: {} });
  assert.equal(views.body.ok, false, JSON.stringify(views.body));
  assert.equal(paths.filter((path) => path.endsWith('/results-job/start')).length, 5, 'each press went to the session’s job');
});

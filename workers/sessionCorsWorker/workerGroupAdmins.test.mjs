// A group's own admins: what each kind of signer may do to a group, through the
// Worker's real entry with real signatures; adding and removing admins; and a
// group saved with one admin before groups had several.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';

import { WORKER_GROUP_ADMINS_MAX } from '../../shared/workerGroupAdmins.mjs';
import {
  APP_ORIGIN, SESSION_ID, SLUG, WORKER_ORIGIN, createSessionEnv, fetchWorker, login, makeRequest, readJson, signedAdminRequest,
  withoutNonceLimit,
} from './sessionWorkerRuntimeFixture.mjs';
import { SESSION_ID as FIXTURE_SESSION_ID, createFixture, principal } from './workerGroupTestFixture.mjs';
import { dispatchAdminWorkerGroupRequest } from './workerGroups.js';

const groupsConfig = {
  groupCreationPolicy: 'participants',
  workerGroupsBootstrap: { version: 2, state: 'fresh_empty', bootstrapId: 'b0'.repeat(32) },
  workerAuthority: { version: 1, participantScopes: ['storage', 'groups'], anonymousScopes: [] },
};

const send = (env, path, { method = 'POST', token, body } = {}) => {
  const headers = new Headers({ Origin: APP_ORIGIN });
  if (token) { headers.set('Authorization', `Bearer ${token}`); headers.set('X-Group-Slug', SLUG); }
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  return fetchWorker(new Request(`${WORKER_ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env)
    .then(readJson);
};
const lower = (wallets) => wallets.map((wallet) => wallet.address.toLowerCase());
const member = (wallet) => ({ principal: { kind: 'evm_address', address: wallet.address } });

// A session that lets participants make groups, and one group a participant made.
const setup = async () => {
  const made = createSessionEnv({ configOverrides: groupsConfig });
  // These tests sign more admin requests in a minute than one person's sign-in count allows.
  withoutNonceLimit(made.env);
  const creator = Wallet.createRandom();
  const created = await send(made.env, '/groups/create', {
    token: await login({ env: made.env, wallet: creator }),
    body: { sessionId: SESSION_ID, group: { label: 'Reading circle' } },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const groupId = created.body.group.groupId;
  // An action on the group, signed by `wallet` as the Admin page signs it.
  const as = (wallet) => (action, body = {}) => signedAdminRequest({ env: made.env, wallet, action, body: { groupId, ...body } });
  return { ...made, creator, groupId, as };
};

test('each of a group’s admins runs it, and members, outsiders and the unsigned can’t', async () => {
  const { env, admin, creator, groupId, as } = await setup();
  const second = Wallet.createRandom();
  const joiner = Wallet.createRandom();
  const outsider = Wallet.createRandom();
  const joinerToken = await login({ env, wallet: joiner });
  const joined = await send(env, '/groups/join', { token: joinerToken, body: { sessionId: SESSION_ID, groupId } });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));

  // Whoever made the group is its admin, and names a second.
  const added = await as(creator)('groups/admins/add', { admin: second.address });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.deepEqual(added.body.group.adminAddresses, lower([creator, second]));

  // The second runs the group as fully as the first.
  const renamed = await as(second)('groups/update', { group: { label: 'Renamed circle', joinMode: 'group_password' } });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.body.group.label, 'Renamed circle');
  const extra = Wallet.createRandom();
  assert.equal((await as(second)('groups/add-member', member(extra))).status, 200);
  const members = await as(second)('groups/list-members');
  assert.equal(members.status, 200, JSON.stringify(members.body));
  assert.equal(members.body.members.length, 2);
  assert.equal((await as(second)('groups/remove-member', member(extra))).status, 200);
  const password = await as(second)('groups/password/set', { signer: Wallet.createRandom().address });
  assert.equal(password.status, 200, JSON.stringify(password.body));
  // Admins change one at a time: a details save that names admins leaves them as they were.
  const ignored = await as(second)('groups/update', { group: { label: 'Renamed circle', adminAddresses: [second.address] } });
  assert.equal(ignored.status, 200, JSON.stringify(ignored.body));
  assert.deepEqual(ignored.body.group.adminAddresses, lower([creator, second]));

  // A member and an outsider are refused whatever they sign, even naming an admin as the actor.
  for (const wallet of [joiner, outsider]) {
    for (const [action, body] of [
      ['groups/update', { group: { label: 'Taken over' } }],
      ['groups/admins/add', { admin: wallet.address }],
      ['groups/admins/add', { admin: wallet.address, actorPrincipal: { kind: 'evm_address', address: creator.address } }],
      ['groups/admins/remove', { admin: creator.address }],
      ['groups/add-member', member(wallet)],
      ['groups/remove-member', member(joiner)],
      ['groups/list-members', {}],
      ['groups/invites/list', {}],
      ['groups/password/set', { signer: wallet.address }],
      ['groups/delete', {}],
    ]) {
      const refused = await as(wallet)(action, body);
      assert.deepEqual([refused.status, refused.body.reason], [403, 'worker_group_admin_required'], action);
    }
  }
  // Unsigned, nothing is done.
  const unsigned = await readJson(await fetchWorker(makeRequest('/admin/groups/update', {
    method: 'POST',
    body: { address: creator.address, sessionSlug: SLUG, sessionId: SESSION_ID, groupId, group: { label: 'Unsigned' } },
  }), env));
  assert.equal(unsigned.status >= 400 && unsigned.status < 500, true, JSON.stringify(unsigned.body));

  // The session's admin runs every group, and removes the second admin, who is refused from then on.
  const removed = await as(admin)('groups/admins/remove', { admin: second.address });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.deepEqual(removed.body.group.adminAddresses, lower([creator]));
  const late = await as(second)('groups/update', { group: { label: 'Too late' } });
  assert.deepEqual([late.status, late.body.reason], [403, 'worker_group_admin_required']);
  // The last admin stays, whoever asks.
  for (const wallet of [creator, admin]) {
    const last = await as(wallet)('groups/admins/remove', { admin: creator.address });
    assert.deepEqual([last.status, last.body.reason], [409, 'worker_group_last_admin']);
  }

  // Members see who runs the group; none of it changed through a refusal.
  const seen = await send(env, `/groups/list?sessionId=${SESSION_ID}`, { method: 'GET', token: joinerToken });
  assert.equal(seen.status, 200, JSON.stringify(seen.body));
  const group = seen.body.groups.find((entry) => entry.groupId === groupId);
  assert.equal(group.label, 'Renamed circle');
  assert.deepEqual(group.adminAddresses, lower([creator]));

  // A group admin may remove themselves while another admin remains.
  assert.equal((await as(creator)('groups/admins/add', { admin: second.address })).status, 200);
  const left = await as(creator)('groups/admins/remove', { admin: creator.address });
  assert.equal(left.status, 200, JSON.stringify(left.body));
  assert.deepEqual(left.body.group.adminAddresses, lower([second]));
  assert.equal((await as(creator)('groups/update', { group: { label: 'Back again' } })).status, 403);
  // And a group admin may delete their group.
  assert.equal((await as(second)('groups/delete')).status, 200);
});

test('a group’s admin reaches only their own groups and can’t make one', async () => {
  const { admin, creator, groupId, as } = await setup();
  const other = await as(admin)('groups/create', { group: { groupId: 'second-table', label: 'Second table', joinMode: 'open' } });
  assert.equal(other.status, 200, JSON.stringify(other.body));
  const otherId = other.body.group.groupId;
  // Another group is refused just as a group that isn't there is, so no one learns which groups exist.
  for (const target of [otherId, 'no-such-group']) {
    for (const [action, body] of [
      ['groups/update', { group: { label: 'Mine now' } }],
      ['groups/admins/add', { admin: creator.address }],
      ['groups/list-members', {}],
      ['groups/invites/list', {}],
    ]) {
      const refused = await as(creator)(action, { ...body, groupId: target });
      assert.deepEqual([refused.status, refused.body.reason], [403, 'worker_group_admin_required'], `${action} ${target}`);
    }
  }
  // Listing shows a group's admin their groups only; the session's admin sees them all.
  const mine = await as(creator)('groups/list');
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.deepEqual(mine.body.groups.map((group) => group.groupId), [groupId]);
  const all = await as(admin)('groups/list');
  assert.deepEqual(all.body.groups.map((group) => group.groupId).sort(), [groupId, otherId].sort());
  assert.deepEqual(all.body.groups.find((group) => group.groupId === otherId).adminAddresses, lower([admin]));
  // Someone who runs no group is refused the list, as before groups had their own admins.
  const none = await as(Wallet.createRandom())('groups/list');
  assert.deepEqual([none.status, none.body.reason], [403, 'worker_group_admin_required']);
  // Making groups and tidying the session's stay with the session's admins.
  for (const action of ['groups/create', 'groups/reconcile-empty']) {
    const refused = await as(creator)(action, { group: { label: 'Side table' } });
    assert.equal(refused.status, 403, `${action}: ${JSON.stringify(refused.body)}`);
  }
});

test('an unlisted group shows in its admins’ own group list, though they aren’t members', async () => {
  const { env, admin, as } = await setup();
  const second = Wallet.createRandom();
  const quiet = await as(admin)('groups/create', {
    group: { groupId: 'quiet-room', label: 'Quiet room', joinMode: 'group_password', listed: false,
      adminAddresses: [admin.address, second.address] },
  });
  assert.equal(quiet.status, 200, JSON.stringify(quiet.body));
  const listed = async (wallet) => {
    const seen = await send(env, `/groups/list?sessionId=${SESSION_ID}`, { method: 'GET', token: await login({ env, wallet }) });
    assert.equal(seen.status, 200, JSON.stringify(seen.body));
    return seen.body.groups.map((group) => group.groupId);
  };
  assert.equal((await listed(second)).includes('quiet-room'), true);
  assert.equal((await listed(Wallet.createRandom())).includes('quiet-room'), false);
});

test('a group has at most the shared number of admins, named at once or one by one', async () => {
  const { env, creator, as } = await setup();
  const others = Array.from({ length: WORKER_GROUP_ADMINS_MAX }, () => Wallet.createRandom().address);
  const creatorToken = await login({ env, wallet: creator });
  // With its maker, one too many.
  const crowded = await send(env, '/groups/create', { token: creatorToken, body: { sessionId: SESSION_ID, group: { label: 'Crowded', adminAddresses: others } } });
  assert.deepEqual([crowded.status, crowded.body.reason], [400, 'too_many_group_admins']);
  const badAddress = await send(env, '/groups/create', { token: creatorToken, body: { sessionId: SESSION_ID, group: { label: 'Typo', adminAddresses: ['0x12'] } } });
  assert.deepEqual([badAddress.status, badAddress.body.reason], [400, 'invalid_group_admin_address']);
  // Named at creation, each once whatever its letter case.
  const named = await send(env, '/groups/create', {
    token: creatorToken,
    body: { sessionId: SESSION_ID, group: { label: 'Named', adminAddresses: [others[0], others[0].toUpperCase().replace('0X', '0x'), creator.address] } },
  });
  assert.equal(named.status, 200, JSON.stringify(named.body));
  assert.deepEqual(named.body.group.adminAddresses, [creator.address, others[0]].map((address) => address.toLowerCase()));

  // One by one up to the limit, then refused.
  for (const address of others.slice(1)) {
    const added = await as(creator)('groups/admins/add', { admin: address });
    assert.equal(added.status, 200, JSON.stringify(added.body));
  }
  const full = await as(creator)('groups/admins/add', { admin: others[0] });
  assert.deepEqual([full.status, full.body.reason], [409, 'too_many_group_admins']);
  // Adding one already there, or removing one who isn't, changes nothing.
  const again = await as(creator)('groups/admins/add', { admin: others[1].toUpperCase().replace('0X', '0x') });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.group.adminAddresses.length, WORKER_GROUP_ADMINS_MAX);
  const absent = await as(creator)('groups/admins/remove', { admin: others[0] });
  assert.equal(absent.status, 200, JSON.stringify(absent.body));
  assert.equal(absent.body.group.adminAddresses.length, WORKER_GROUP_ADMINS_MAX);
  // Something that isn't an address is refused.
  for (const admin of ['not-an-address', '', undefined]) {
    const refused = await as(creator)('groups/admins/add', { admin });
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
  }
});

test('a new group’s admins are those it names, the one an older site names, or whoever makes it', async () => {
  const { admin, as } = await setup();
  const named = Wallet.createRandom().address;
  for (const [group, expected] of [
    [{ label: 'Older site', adminAddress: named }, [named]],
    [{ label: 'Both named', adminAddresses: [named], adminAddress: admin.address }, [named]],
    [{ label: 'None named', adminAddresses: [] }, [admin.address]],
    [{ label: 'Nothing said' }, [admin.address]],
  ]) {
    const created = await as(admin)('groups/create', { group });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.deepEqual(created.body.group.adminAddresses, expected.map((address) => address.toLowerCase()), group.label);
  }
});

// The fixture's group, with its record and its coordinator's state as a Worker
// that kept one admin per group saved them.
const savedWithOneAdmin = async (owner) => {
  const f = await createFixture();
  const recordKey = [...f.values.keys()].find((key) => key.startsWith('ce-worker-group:') && key.endsWith(':salon'));
  const { adminAddresses: _adminAddresses, ...record } = JSON.parse(f.values.get(recordKey));
  f.values.set(recordKey, JSON.stringify({ ...record, adminAddress: owner }));
  const [stateKey, state] = [...f.groupState.store].find(([key, value]) => key.endsWith(':salon') && value?.phase === 'active');
  delete state.adminAddresses;
  f.groupState.store.set(stateKey, state);
  const record_ = () => JSON.parse(f.values.get(recordKey));
  const state_ = () => f.groupState.store.get(stateKey);
  return { f, record: record_, state: state_, recordKey };
};

// A group action signed by `address`, who is not a session admin.
const asGroupAdmin = (f, address) => async (action, body = {}) => {
  const current = await (await f.env.CE_SESSION_COORDINATOR.get().fetch('https://session-coordinator.internal/session-config/current', {
    method: 'POST', body: JSON.stringify({ slug: 'fixture' }),
  })).json();
  const response = await dispatchAdminWorkerGroupRequest({
    action, body: { sessionId: FIXTURE_SESSION_ID, groupId: 'salon', ...body }, config: f.sessionConfig, env: f.env, slug: 'fixture',
    adminAddress: address, asGroupAdmin: true, headers: {}, deps: { json: (payload, status) => ({ status, body: payload }) },
    expectedAuthority: { actor: address.toLowerCase(), revision: current.revision, authzEpoch: current.config?.authzEpoch ?? 0 },
  });
  return { status: response.status, ...response.body };
};

test('a group saved with one admin keeps that admin, who can add more', async () => {
  const owner = principal(7).address;
  const next = principal(8).address;
  const { f, record, state } = await savedWithOneAdmin(owner);
  assert.equal(record().adminAddress, owner);
  assert.equal(Object.hasOwn(state(), 'adminAddresses'), false);

  const stranger = await asGroupAdmin(f, principal(9).address)('groups/update', { group: { label: 'Not yours' } });
  assert.deepEqual([stranger.status, stranger.reason], [403, 'worker_group_admin_required']);
  const renamed = await asGroupAdmin(f, owner)('groups/update', { group: { label: 'Still mine' } });
  assert.equal(renamed.status, 200, JSON.stringify(renamed));
  // The first save rewrites the group with its admins as a list.
  assert.deepEqual(record().adminAddresses, [owner]);
  assert.equal(Object.hasOwn(record(), 'adminAddress'), false);
  assert.deepEqual(state().adminAddresses, [owner]);

  const added = await asGroupAdmin(f, owner)('groups/admins/add', { admin: next });
  assert.equal(added.status, 200, JSON.stringify(added));
  assert.deepEqual(record().adminAddresses, [owner, next]);
  assert.deepEqual(state().adminAddresses, [owner, next]);
  assert.equal((await asGroupAdmin(f, next)('groups/update', { group: { label: 'Shared now' } })).status, 200);
});

test('an admin change cut off mid-save is finished by the next request, once', async () => {
  const owner = principal(7).address;
  const next = principal(8).address;
  const { f, record, state } = await savedWithOneAdmin(owner);
  f.kv.failPut = (key) => key.startsWith('ce-worker-group:') && key.endsWith(':salon');
  const cut = await asGroupAdmin(f, owner)('groups/admins/add', { admin: next });
  assert.equal(cut.status, 503, JSON.stringify(cut));
  // The retry finishes the saved intent, and adds no second copy.
  const retried = await asGroupAdmin(f, owner)('groups/admins/add', { admin: next });
  assert.equal(retried.status, 200, JSON.stringify(retried));
  assert.deepEqual(record().adminAddresses, [owner, next]);
  assert.deepEqual(state().adminAddresses, [owner, next]);
  assert.equal(state().phase, 'active');
});

test('a group admin who isn’t one gets no outcome of another’s interrupted change', async () => {
  const owner = principal(7).address;
  const { f, record } = await savedWithOneAdmin(owner);
  f.kv.failPut = (key) => key.startsWith('ce-worker-group:') && key.endsWith(':salon');
  assert.equal((await f.admin('groups/delete')).status, 503);
  // The delete was the session admin's; a stranger's retry finishes it but is told only that it isn't theirs.
  const stranger = await asGroupAdmin(f, principal(9).address)('groups/delete');
  assert.deepEqual([stranger.status, stranger.reason], [403, 'worker_group_admin_required']);
  assert.equal(typeof record().deletedAt, 'string');
});

// The coordinators, recording the paths they're sent. A path in `older` is
// answered as code from before group admins answers a path it doesn't know.
const watchCoordinators = (f) => {
  const seen = [];
  const older = new Set();
  for (const binding of ['CE_SESSION_COORDINATOR', 'CE_WORKER_GROUP_COORDINATOR']) {
    const namespace = f.env[binding];
    f.env[binding] = {
      ...namespace,
      get: (id) => ({
        fetch: (url, init) => {
          const { pathname } = new URL(url);
          seen.push(pathname);
          return older.has(pathname)
            ? new Response(JSON.stringify({ error: 'Not found.' }), { status: 404 })
            : namespace.get(id).fetch(url, init);
        },
      }),
    };
  }
  return { seen, older };
};

test('a group admin’s change takes paths of its own, which older coordinators refuse', async () => {
  const owner = principal(7).address;
  const { f, record } = await savedWithOneAdmin(owner);
  const { seen, older } = watchCoordinators(f);
  const toSession = '/session-config/worker-groups/mutate-as-group-admin';
  const toGroup = '/worker-groups/mutate-as-group-admin';
  assert.equal((await asGroupAdmin(f, owner)('groups/update', { group: { label: 'Mine' } })).status, 200);
  assert.deepEqual([toSession, toGroup, '/worker-groups/mutate'].map((path) => seen.includes(path)), [true, true, false]);
  // A session admin's change keeps the paths every coordinator knows.
  seen.length = 0;
  assert.equal((await f.admin('groups/update', { group: { label: 'Session admin' } })).status, 200);
  assert.deepEqual(['/session-config/worker-groups/mutate', '/worker-groups/mutate', toGroup].map((path) => seen.includes(path)),
    [true, true, false]);

  // While either coordinator still runs older code, as during a deploy, the change is refused and nothing changes.
  for (const path of [toSession, toGroup]) {
    older.clear();
    older.add(path);
    const refused = await asGroupAdmin(f, owner)('groups/update', { group: { label: 'Through older code' } });
    assert.equal(refused.status, 404, `${path}: ${JSON.stringify(refused)}`);
    assert.equal(record().label, 'Session admin');
  }
  // Those paths take only a change that names its group admin.
  older.clear();
  for (const [binding, path] of [['CE_SESSION_COORDINATOR', toSession], ['CE_WORKER_GROUP_COORDINATOR', toGroup]]) {
    const response = await f.env[binding].get().fetch(`https://session-coordinator.internal${path}`, {
      method: 'POST',
      body: JSON.stringify({ slug: 'fixture', sessionId: FIXTURE_SESSION_ID, operation: 'update', groupId: 'salon',
        input: { label: 'Nameless' }, actorPrincipal: principal(9) }),
    });
    assert.deepEqual([response.status, (await response.json()).reason], [403, 'worker_group_admin_required'], path);
  }
  assert.equal(record().label, 'Session admin');
});

test('a details save keeps the admins the coordinator holds, whatever an older copy of the record says', async () => {
  const owner = principal(7).address;
  const next = principal(8).address;
  const { f, record, state, recordKey } = await savedWithOneAdmin(owner);
  assert.equal((await asGroupAdmin(f, owner)('groups/admins/add', { admin: next })).status, 200);
  const withNext = f.values.get(recordKey);
  assert.equal((await asGroupAdmin(f, owner)('groups/admins/remove', { admin: next })).status, 200);
  // KV can go on serving the record from before the removal for a while.
  f.values.set(recordKey, withNext);
  const saved = await f.admin('groups/update', { group: { label: 'Renamed salon' } });
  assert.equal(saved.status, 200, JSON.stringify(saved));
  assert.deepEqual(state().adminAddresses, [owner]);
  assert.deepEqual(record().adminAddresses, [owner]);
  const late = await asGroupAdmin(f, next)('groups/update', { group: { label: 'Back in' } });
  assert.deepEqual([late.status, late.reason], [403, 'worker_group_admin_required']);
});

test('so does a save that entry code from before group admins passes on with the one admin an older site sends', async () => {
  const owner = principal(7).address;
  const next = principal(8).address;
  const { f, record, state, recordKey } = await savedWithOneAdmin(owner);
  assert.equal((await asGroupAdmin(f, owner)('groups/admins/add', { admin: next })).status, 200);
  const withNext = f.values.get(recordKey);
  assert.equal((await asGroupAdmin(f, owner)('groups/admins/remove', { admin: next })).status, 200);
  f.values.set(recordKey, withNext);
  // During a deploy, older entry code still forwards a session admin's save as it came, adminAddress and all.
  // Here it names the admin just removed, who must stay out.
  const saved = await f.mutate({ operation: 'update', input: { label: 'Renamed salon', adminAddress: next } });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.deepEqual(state().adminAddresses, [owner]);
  assert.deepEqual(record().adminAddresses, [owner]);
  const late = await asGroupAdmin(f, next)('groups/update', { group: { label: 'Back in' } });
  assert.deepEqual([late.status, late.reason], [403, 'worker_group_admin_required']);
});

// A group's own agent is set in the group's record: the Session Agent's
// setting, changed by whoever may change the group and by no one else.
test('a group’s admins set its agent, as the session’s admins may; no one else does', async () => {
  const { env, admin, creator, groupId, as } = await setup();
  const outsider = Wallet.createRandom();
  const members = { match: 'any', conditions: [{ kind: 'worker_group', groupIds: [groupId] }] };
  const agent = { audiences: [{ who: members, answers: 'detailed' }], instructions: { detailed: 'Keep it short.' }, history: true };

  const set = await as(creator)('groups/update', { group: { agent } });
  assert.deepEqual([set.status, set.body.group?.agent], [200, agent], JSON.stringify(set.body));
  // A later save of the group's details that names no agent keeps it.
  const renamed = await as(creator)('groups/update', { group: { label: 'Renamed circle' } });
  assert.deepEqual([renamed.body.group.label, renamed.body.group.agent], ['Renamed circle', agent]);
  // It shows wherever the group's record does.
  const listed = await as(creator)('groups/list');
  assert.deepEqual(listed.body.groups.find((group) => group.groupId === groupId).agent, agent);

  // Not a setting: refused whole, and the one saved stays.
  for (const bad of [{ audiences: 'everyone' }, { audiences: [], secretWord: 'x' }, 'on', { audiences: [{ who: members, answers: 'everything' }] }]) {
    const refused = await as(creator)('groups/update', { group: { agent: bad } });
    assert.deepEqual([refused.status, refused.body.reason], [400, 'invalid_group_agent'], JSON.stringify(bad));
  }
  // A treasury is a name kept for later: nothing is stored under it.
  const treasury = await as(creator)('groups/update', { group: { treasury: { address: creator.address } } });
  assert.deepEqual([treasury.status, treasury.body.reason], [400, 'group_treasury_unavailable']);
  // Someone who runs neither the group nor the session changes nothing.
  for (const change of [{ agent: null }, { agent: { audiences: [] } }]) {
    const refused = await as(outsider)('groups/update', { group: change });
    assert.deepEqual([refused.status, refused.body.reason], [403, 'worker_group_admin_required']);
  }
  assert.deepEqual((await as(creator)('groups/list')).body.groups.find((group) => group.groupId === groupId).agent, agent);

  // The session's admin changes any group's agent, and takes it away.
  const general = { audiences: [{ who: members, answers: 'general' }] };
  const changed = await as(admin)('groups/update', { group: { agent: general } });
  assert.deepEqual([changed.status, changed.body.group.agent], [200, general], JSON.stringify(changed.body));
  const removed = await as(admin)('groups/update', { group: { agent: null } });
  assert.deepEqual([removed.status, 'agent' in removed.body.group], [200, false], JSON.stringify(removed.body));
});

// A create the Worker refuses for what it was asked to hold wrote nothing, so the slot the coordinator kept
// for it is given back: left pending, it would refuse every later list and backup. Only a session's admin
// can name an agent as a group is made; a participant's new group takes none.
test('a group refused for its agent or a treasury leaves the session’s groups as they were', async () => {
  const { env, admin, creator, groupId, as } = await setup();
  const creatorToken = await login({ env, wallet: creator });
  const lists = async () => {
    const [signed, own] = [await as(admin)('groups/list'), await send(env, '/groups/list', { token: creatorToken, body: { sessionId: SESSION_ID } })];
    assert.deepEqual([signed.status, own.status], [200, 200], JSON.stringify([signed.body, own.body]));
    return signed.body.groups.map((group) => group.groupId);
  };
  for (const [refusal, group] of [
    ['invalid_group_agent', { label: 'Bad agent', agent: 'on' }],
    ['invalid_group_agent', { label: 'Bad agent', agent: { audiences: 'everyone' } }],
    ['group_treasury_unavailable', { label: 'Treasury', treasury: {} }],
  ]) {
    const refused = await as(admin)('groups/create', { group });
    assert.deepEqual([refused.status, refused.body.reason], [400, refusal], JSON.stringify(refused.body));
    assert.deepEqual(await lists(), [groupId]);
  }
  // The next group is made as usual, and its id is free to it.
  const made = await as(admin)('groups/create', { group: { groupId: 'second-table', label: 'Second table' } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.deepEqual((await lists()).sort(), [groupId, 'second-table'].sort());
});

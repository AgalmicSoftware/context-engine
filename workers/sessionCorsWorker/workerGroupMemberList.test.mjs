// A group's member list as a results page filtered by that group reads it:
// a page of members is one KV list and no read each, and a reader who already
// holds the whole list is told when nothing has changed.
import test from 'node:test';
import assert from 'node:assert/strict';

import { SESSION_ID, createFixture, principal } from './workerGroupTestFixture.mjs';
import { listWorkerGroupMembers, listWorkerGroupMembersForPrincipal } from './workerGroups.js';

const members = (f, index, more = {}) => listWorkerGroupMembersForPrincipal({ env: f.env, slug: 'fixture', sessionId: SESSION_ID,
  groupId: 'salon', principal: principal(index), ...more });
const remove = (f, index) => f.mutate({ operation: 'remove-member', principal: principal(index), remover: 'admin' });

test('a page of members reads no member record, and shows what a read of each would', async () => {
  const f = await createFixture({ memberVisibility: 'session' });
  for (let index = 0; index < 6; index += 1) assert.equal((await f.join(index)).ok, true);
  assert.equal((await remove(f, 5)).ok, true);
  const whole = await listWorkerGroupMembers({ env: f.env, slug: 'fixture', sessionId: SESSION_ID, groupId: 'salon' });
  f.kv.gets = 0;
  const page = await members(f, 0);
  assert.equal(page.ok, true, JSON.stringify(page));
  // The group's own record, and nothing per member.
  assert.equal(f.kv.gets, 1);
  assert.equal(page.memberCount, 5);
  assert.deepEqual(page.members, whole.members.map(({ groupId, sessionSlug, principal: who, addedAt }) => ({ groupId, sessionSlug, principal: who, addedAt })));
  assert.equal(page.members.length, 5);
  // Read in small pages, the same members come in the same order.
  const paged = [];
  let cursor = '';
  do {
    const next = await members(f, 0, { limit: 2, cursor });
    paged.push(...next.members);
    cursor = next.nextCursor;
  } while (cursor);
  assert.deepEqual(paged, page.members);
});

test('a member stored before lists carried what they show is read as before', async () => {
  const f = await createFixture({ memberVisibility: 'session' });
  for (let index = 0; index < 3; index += 1) assert.equal((await f.join(index)).ok, true);
  const before = await members(f, 0);
  f.kv.metadata.clear();
  f.kv.gets = 0;
  const after = await members(f, 0);
  assert.deepEqual(after.members, before.members);
  assert.equal(f.kv.gets, 4);
});

test('a reader holding the list is told it is unchanged until someone joins or leaves', async (t) => {
  const realNow = Date.now.bind(Date);
  let later = 0;
  t.mock.method(Date, 'now', () => realNow() + later);
  const f = await createFixture({ memberVisibility: 'session' });
  for (let index = 0; index < 3; index += 1) assert.equal((await f.join(index)).ok, true);
  // The member records are listed from KV, which may trail a join or leave for a minute: a list read that
  // soon carries no version, so no reader keeps one that may be behind, and a held version is not honoured.
  const early = await members(f, 0);
  assert.deepEqual([early.version, early.members.length], [undefined, 3]);
  later += 120_000;
  const held = await members(f, 0);
  assert.ok(held.version);
  f.kv.gets = 0;
  const same = await members(f, 0, { known: held.version });
  assert.deepEqual([same.unchanged, same.members, same.memberCount, same.version, same.nextCursor], [true, [], 3, held.version, '']);
  assert.equal(f.kv.gets, 1);
  // A join, then a leave that puts the count back: the list differs each time.
  assert.equal((await f.join(3)).ok, true);
  const joined = await members(f, 0, { known: held.version });
  assert.deepEqual([joined.unchanged, joined.members.length, joined.version], [undefined, 4, undefined]);
  assert.equal((await remove(f, 3)).ok, true);
  later += 120_000;
  const left = await members(f, 0, { known: held.version });
  assert.deepEqual([left.unchanged, left.members.length, left.memberCount], [undefined, 3, 3]);
  assert.ok(left.version);
  assert.notEqual(left.version, held.version);
  // A later page is never answered "unchanged".
  assert.equal((await members(f, 0, { known: left.version, cursor: 'x' })).unchanged, undefined);
});

test('who may see the list is checked before a reader is told anything, held version or not', async () => {
  const f = await createFixture({ memberVisibility: 'members' });
  for (let index = 0; index < 2; index += 1) assert.equal((await f.join(index)).ok, true);
  const held = await members(f, 0);
  assert.equal(held.ok, true, JSON.stringify(held));
  // Someone who isn't a member, sending a member's version.
  const outsider = await members(f, 9, { known: held.version });
  assert.deepEqual([outsider.ok, outsider.status, outsider.members], [false, 403, undefined]);
  // A member who has left is refused the same.
  assert.equal((await remove(f, 1)).ok, true);
  assert.equal((await members(f, 1, { known: held.version })).ok, false);
});

test('a list that trails a leave and a join is never kept as the current one', async (t) => {
  const realNow = Date.now.bind(Date);
  let later = 0;
  t.mock.method(Date, 'now', () => realNow() + later);
  const f = await createFixture({ memberVisibility: 'session' });
  for (let index = 0; index < 3; index += 1) assert.equal((await f.join(index)).ok, true);
  later += 120_000;
  const held = await members(f, 0);
  // KV still lists the members as they were, while one leaves and another joins: the count is the same.
  const list = f.kv.list.bind(f.kv);
  const before = await list({ prefix: 'ce-worker-group-member:' });
  f.kv.list = async (options = {}) => (String(options.prefix).startsWith('ce-worker-group-member:') ? before : list(options));
  assert.equal((await remove(f, 2)).ok, true);
  assert.equal((await f.join(3)).ok, true);
  const behind = await members(f, 0, { known: held.version });
  assert.deepEqual([behind.unchanged, behind.version, behind.memberCount], [undefined, undefined, 3]);
  // Once KV has caught up and the change is two minutes old, the list is current and carries its version.
  f.kv.list = list;
  later += 120_000;
  const current = await members(f, 0, { known: held.version });
  assert.deepEqual([current.unchanged, current.members.length], [undefined, 3]);
  assert.notEqual(current.version, held.version);
  assert.ok(!JSON.stringify(current.members).includes(principal(2).address.slice(2).toLowerCase()));
});

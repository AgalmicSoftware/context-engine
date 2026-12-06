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

test('a reader holding the list is told it is unchanged until someone joins or leaves', async () => {
  const f = await createFixture({ memberVisibility: 'session' });
  for (let index = 0; index < 3; index += 1) assert.equal((await f.join(index)).ok, true);
  const held = await members(f, 0);
  assert.ok(held.version);
  f.kv.gets = 0;
  const same = await members(f, 0, { known: held.version });
  assert.deepEqual([same.unchanged, same.members, same.memberCount, same.version, same.nextCursor], [true, [], 3, held.version, '']);
  assert.equal(f.kv.gets, 1);
  // A join, then a leave that puts the count back: the list differs each time.
  assert.equal((await f.join(3)).ok, true);
  const joined = await members(f, 0, { known: held.version });
  assert.deepEqual([joined.unchanged, joined.members.length], [undefined, 4]);
  assert.equal((await remove(f, 3)).ok, true);
  const left = await members(f, 0, { known: held.version });
  assert.deepEqual([left.unchanged, left.members.length, left.memberCount], [undefined, 3, 3]);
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

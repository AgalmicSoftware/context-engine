import test from 'node:test';
import assert from 'node:assert/strict';

import { Wallet } from 'ethers';

import { isListedSessionAdmin, resolveRoleAddressSet, resolveSessionAdminAddresses } from './sessionAdmins.js';
import { resolveWorkerCanonicalLoginScopes } from './workerCanonicalAuthority.js';
import { createSessionEnv, signedAdminRequest } from './sessionWorkerRuntimeFixture.mjs';

const address = (digit) => `0x${String(digit).repeat(40)}`;

test('the admin list reads every place a config names an admin, creator first, addresses only', () => {
  const config = {
    adminAddress: ` ${address(1).toUpperCase().replace('0X', '0x')} `,
    adminAddresses: [address(2), [address(3)], 'not an address'],
    admin: { addresses: [address(4)] },
    workerRoles: { admin: { addresses: [address(5)], members: [address(6)] }, moderator: [address(7)] },
    roles: { admin: address(8) },
    authorization: { roles: { admin: { members: [address(9)] } } },
    resultsAdminAddresses: [address('a')],
  };
  assert.deepEqual([...resolveSessionAdminAddresses(config)], [1, 2, 3, 4, 5, 6, 8, 9].map(address));
  assert.equal(isListedSessionAdmin(config, address(2).toUpperCase().replace('0X', '0x')), true);
  assert.equal(isListedSessionAdmin(config, address('a')), false);
  assert.equal(isListedSessionAdmin(config, 'not an address'), false);
  assert.deepEqual([...resolveRoleAddressSet({ config, role: 'moderator' })], [address(7)]);
  assert.deepEqual([...resolveSessionAdminAddresses(undefined)], []);
  // A key made from a person's sign-in finds no admin, and keeps any other role its account holds.
  assert.deepEqual([...resolveSessionAdminAddresses(config, { agentKey: true })], []);
  assert.deepEqual([...resolveRoleAddressSet({ config, role: 'admin', agentKey: true })], []);
  assert.deepEqual([...resolveRoleAddressSet({ config, role: 'moderator', agentKey: true })], [address(7)]);
});

test("an admin's key gets a member's scopes: no admin scope, and the sign-in rule applies", async () => {
  const config = { adminAddress: address(1), sessionModeProfile: { authority: { mode: 'worker_canonical' } },
    workerAuthority: { version: 1, loginGate: { conditions: [] }, participantScopes: ['storage'] } };
  const scopes = (agentKey) => resolveWorkerCanonicalLoginScopes({ address: address(1), config, agentKey });
  assert.deepEqual(await scopes(false), { storage: true, admin: true });
  assert.deepEqual(await scopes(true), { storage: true });
  // A rule that names the admin role, or a group the admin is not in, admits the admin but not their key.
  for (const condition of [{ kind: 'worker_role', role: 'admin' }, { kind: 'worker_group', groupId: 'circle' }]) {
    config.workerAuthority.loginGate.conditions = [condition];
    const deps = { isWorkerGroupMember: async () => ({ ok: false }) };
    assert.deepEqual(await resolveWorkerCanonicalLoginScopes({ address: address(1), config, deps }), { storage: true, admin: true });
    await assert.rejects(resolveWorkerCanonicalLoginScopes({ address: address(1), config, deps, agentKey: true }), /login gate failed/);
  }
  // A role other than admin still admits the key.
  config.workerRoles = { moderator: [address(1)] };
  config.workerAuthority.loginGate.conditions = [{ kind: 'worker_role', role: 'moderator' }];
  assert.deepEqual(await resolveWorkerCanonicalLoginScopes({ address: address(1), config, agentKey: true }), { storage: true });
});

test('a co-admin saves settings as the creator does; a results admin and a stranger may not', async () => {
  const coAdmin = Wallet.createRandom();
  const resultsAdmin = Wallet.createRandom();
  // A profile complete enough to save, as the settings page sends it.
  const sessionModeProfile = {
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
  };
  const { env } = createSessionEnv({ configOverrides: {
    sessionModeProfile, adminAddresses: [coAdmin.address], resultsAdminAddresses: [resultsAdmin.address.toLowerCase()],
  } });
  const save = (wallet, agentParticipationEnabled) => signedAdminRequest({
    env, wallet, action: 'set-config', body: { config: { agentParticipationEnabled } },
  });
  const saved = await save(coAdmin, false);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  for (const wallet of [resultsAdmin, Wallet.createRandom()]) {
    const refused = await save(wallet, true);
    assert.equal(refused.status, 403, JSON.stringify(refused.body));
  }
});

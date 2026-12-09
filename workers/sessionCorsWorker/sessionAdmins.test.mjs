import test from 'node:test';
import assert from 'node:assert/strict';

import { Wallet } from 'ethers';

import { isListedSessionAdmin, resolveRoleAddressSet, resolveSessionAdminAddresses } from './sessionAdmins.js';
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

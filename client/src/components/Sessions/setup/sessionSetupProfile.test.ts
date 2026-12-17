import {
  compileSessionModeProfile,
  sessionModeAllowsAnonymousWorkerGroupDiscovery,
  validateSessionModeProfile,
} from '../../../utilities/session/sessionModeProfile';
import { sessionAnswersRequireLogin } from '../../../utilities/session/sessionCapabilityProjection';
import {
  defaultCloudflarePayloadAccess,
  defaultSessionSetupProfile,
  editSessionSetupProfile,
  sessionAccessGroups,
  setSessionAccessGroups,
  setEncryptionMode,
  setHosting,
  setResultsVisibility,
  usesDefaultEnvelopeRules,
} from './sessionSetupProfile';

const issueCodes = (profile: unknown) => validateSessionModeProfile(profile).issues.map((issue) => issue.code);

describe('session setup profile edits', () => {
  it('starts from the quick path: Worker-hosted, passkeys, optional surfaces off', () => {
    const profile = defaultSessionSetupProfile();
    expect(profile.authority.mode).toBe('worker_canonical');
    expect(profile.identity).toEqual({ default: 'passkey', enabled: ['passkey'] });
    expect(Object.entries(profile.surfaces).filter(([, on]) => on)).toEqual([['web', true]]);
  });

  it('starts with every answer shown to signed-in members, unencrypted behind the session gate', () => {
    const profile = defaultSessionSetupProfile();
    expect(profile.results.visibility).toBe('session_member_full');
    expect(profile.encryption).toEqual({ mode: 'none' });
    expect(profile.storage.payloadAccessControl).toEqual({
      ...defaultCloudflarePayloadAccess(),
      encryption: 'none',
    });
    expect(issueCodes(profile)).toEqual([]);
    expect(sessionModeAllowsAnonymousWorkerGroupDiscovery(profile)).toBe(false);
    expect(sessionAnswersRequireLogin(profile)).toBe(true);
  });

  it('lets signed-out visitors read only once the creator chooses public results', () => {
    const open = editSessionSetupProfile(defaultSessionSetupProfile(), (draft) =>
      setResultsVisibility(draft, 'public_full_if_storage_public'),
    ).profile;
    expect(sessionAnswersRequireLogin(open)).toBe(false);
    expect(open.storage.payloadAccessControl).toEqual({ gate: 'none', encryption: 'none' });
    expect(issueCodes(open)).toEqual([]);
    const members = editSessionSetupProfile(open, (draft) =>
      setResultsVisibility(draft, 'session_member_full'),
    ).profile;
    expect(sessionAnswersRequireLogin(members)).toBe(true);
    expect(members.storage.payloadAccessControl?.gate).toBe('role_gate');
    expect(issueCodes(members)).toEqual([]);
  });

  it('keeps the private access policy for sessions that leave public results', () => {
    expect(defaultCloudflarePayloadAccess().gate).toBe('role_gate');
    expect(defaultCloudflarePayloadAccess().accessConditions?.conditions.length).toBeGreaterThan(0);
  });

  it('edits a copy, marks it custom and keeps the web surface on', () => {
    const before = defaultSessionSetupProfile();
    const { profile } = editSessionSetupProfile(before, (draft) => {
      draft.surfaces.agentHttp = true;
      draft.surfaces.web = false;
    });
    expect(before.surfaces.agentHttp).toBe(false);
    expect(profile.preset).toBe('custom');
    expect(profile.surfaces).toMatchObject({ web: true, agentHttp: true });
    expect(validateSessionModeProfile(profile).valid).toBe(true);
  });

  it('keeps a conflicting edit for the page to flag, compiling storage from the last valid profile', () => {
    const before = defaultSessionSetupProfile();
    const { profile, compiled } = editSessionSetupProfile(before, (draft) => {
      draft.storage = { backend: 'arweave' };
    });
    expect(profile.storage).toEqual({ backend: 'arweave' });
    expect(issueCodes(profile)).toContain('worker_authority_requires_cloudflare');
    expect(compiled.storageProfile).toEqual(compileSessionModeProfile(before).storageProfile);
  });

  it('brings the storage, sign-in and permissions each hosting choice needs', () => {
    const onChain = editSessionSetupProfile(defaultSessionSetupProfile(), (draft) =>
      setHosting(draft, 'evm_registry_canonical', 84532),
    ).profile;
    expect(onChain).toMatchObject({
      authority: { mode: 'evm_registry_canonical' },
      evm: { registryChainId: 84532 },
      storage: { backend: 'arweave' },
      identity: { default: 'wallet', enabled: ['wallet', 'passkey'] },
      authorization: { mechanisms: ['sbt_onchain'] },
      encryption: { mode: 'none' },
    });
    expect(issueCodes(onChain)).toEqual([]);
    // Unencrypted answers on Arweave are public anyway, so members-only results become public.
    expect(onChain.results.visibility).toBe('public_full_if_storage_public');
    const back = editSessionSetupProfile(onChain, (draft) => setHosting(draft, 'worker_canonical', null)).profile;
    expect(back.evm.registryChainId).toBeNull();
    expect(back.storage.backend).toBe('cloudflare');
    expect(issueCodes(back)).toEqual([]);
    expect(back.results.visibility).toBe('public_full_if_storage_public');
    expect(back.storage.payloadAccessControl).toEqual({ gate: 'none', encryption: 'none' });
  });

  it('moves public results off encrypted storage and back to the default access policy', () => {
    const open = editSessionSetupProfile(defaultSessionSetupProfile(), (draft) => {
      setEncryptionMode(draft, 'none', null);
      setResultsVisibility(draft, 'public_full_if_storage_public');
    }).profile;
    expect(open.storage.payloadAccessControl).toEqual({ gate: 'none', encryption: 'none' });
    expect(issueCodes(open)).toEqual([]);
    const encrypted = editSessionSetupProfile(open, (draft) =>
      setEncryptionMode(draft, 'worker_envelope', null),
    ).profile;
    expect(encrypted.results.visibility).toBe('session_member_full');
    expect(encrypted.storage.payloadAccessControl?.gate).toBe('role_gate');
    expect(usesDefaultEnvelopeRules(encrypted)).toBe(true);
    expect(issueCodes(encrypted)).toEqual([]);
  });

  it('keeps encrypted on-chain answers to their owners, since only the Worker serves members', () => {
    const onChain = editSessionSetupProfile(defaultSessionSetupProfile(), (draft) => {
      setHosting(draft, 'evm_registry_canonical', 84532);
      setEncryptionMode(draft, 'lit', 84532);
    }).profile;
    expect(onChain.results.visibility).toBe('participant_aggregate');
    expect(issueCodes(onChain)).toEqual([]);
  });
});

describe('access to a whole session', () => {
  it('keeps the admin, restricts to any of the groups, and never clears them by switching results', () => {
    const before = defaultSessionSetupProfile();
    before.results.visibility = 'participant_aggregate';
    expect(sessionAccessGroups(before)).toEqual([]);
    const { profile, compiled } = editSessionSetupProfile(before, (p) => setSessionAccessGroups(p, ['west', 'east']));
    const conditions = {
      match: 'any',
      conditions: [
        { kind: 'worker_role', role: 'admin' },
        { kind: 'worker_group', groupIds: ['west', 'east'] },
      ],
    };
    expect(profile.storage.payloadAccessControl?.accessConditions).toEqual(conditions);
    expect(compiled.storageProfile.payloadAccessControl).toMatchObject({
      accessConditions: conditions,
      gate: 'role_gate',
      encryption: 'none',
    });
    expect(profile.results.visibility).toEqual('participant_aggregate');
    expect(issueCodes(profile)).toEqual([]);
    expect(sessionAccessGroups(profile)).toEqual(['west', 'east']);
    const attempted = editSessionSetupProfile(profile, (p) => setResultsVisibility(p, 'public_full_if_storage_public'));
    expect(attempted.profile).toEqual(profile);
    const cleared = editSessionSetupProfile(profile, (p) => setSessionAccessGroups(p, []));
    expect(cleared.profile.storage.payloadAccessControl).toEqual(before.storage.payloadAccessControl);
  });
  it('leaves custom, encrypted and public settings alone', () => {
    const custom = defaultSessionSetupProfile();
    const permitted = custom.storage.payloadAccessControl!;
    permitted.accessConditions = { match: 'all', conditions: [{ kind: 'worker_role', role: 'admin' }] };
    const encrypted = defaultSessionSetupProfile();
    setEncryptionMode(encrypted, 'worker_envelope', null);
    const everyone = defaultSessionSetupProfile();
    setResultsVisibility(everyone, 'public_full_if_storage_public');
    for (const profile of [custom, encrypted, everyone]) {
      const before = JSON.stringify(profile);
      expect(sessionAccessGroups(profile)).toBeNull();
      setSessionAccessGroups(profile, ['east']);
      expect(JSON.stringify(profile)).toEqual(before);
    }
  });
});

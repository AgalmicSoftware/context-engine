import type { SessionModeProfile, SessionModeAccessConditionDocument } from './sessionModeProfile';
import {
  SESSION_MODE_PRESET_IDS,
  cloneSessionModePreset,
  compileSessionModeProfile,
  sessionModeAllowsAnonymousWorkerGroupDiscovery,
  validateSessionModeProfile,
} from './sessionModeProfile';
import { defaultSessionSetupProfile } from '../../components/Sessions/setup/sessionSetupProfile';
import {
  validateDeploymentModeValues,
  validateWorkerConfigModeValues,
  workerConfigAllowsAnonymousGroupDiscovery,
} from '../../../../workers/shared/workerConfigModeValidation.mjs';

const requireModeProfile = (profile: unknown): SessionModeProfile => {
  if (!validateSessionModeProfile(profile).valid) throw new Error('Expected a valid mode profile fixture');
  return profile as SessionModeProfile;
};

const expectValidatorParity = (profile: unknown, expectedValid: boolean) => {
  expect(validateSessionModeProfile(profile).valid).toBe(expectedValid);
  const expectedWorkerResult = expectedValid ? { ok: true } : expect.objectContaining({ ok: false });
  const storageProfile = expectedValid
    ? compileSessionModeProfile(requireModeProfile(profile)).storageProfile
    : undefined;
  const profileBearingRecord = {
    sessionModeProfile: profile,
    ...(storageProfile ? { storageProfile } : {}),
  };
  expect(validateDeploymentModeValues(profileBearingRecord)).toEqual(expectedWorkerResult);
  expect(validateWorkerConfigModeValues(profileBearingRecord)).toEqual(expectedWorkerResult);
};

describe('session mode profile client/Worker validator parity', () => {
  it('accepts the profile a new session starts from', () => {
    expectValidatorParity(defaultSessionSetupProfile(), true);
  });

  it('accepts both exact named presets', () => {
    for (const preset of [
      SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE,
      SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED,
    ]) {
      expectValidatorParity(cloneSessionModePreset(preset), true);
    }
  });

  it('agrees on which rules may name groups', () => {
    const withRule = (rule: SessionModeAccessConditionDocument, at: 'encryption' | 'storage') => {
      const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
      profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
      if (at === 'encryption') profile.encryption.accessConditions = rule;
      else profile.storage.payloadAccessControl!.accessConditions = rule;
      return profile;
    };
    const group = { kind: 'worker_group' as const, groupIds: ['rxc'] };
    const admin = { kind: 'worker_role' as const, role: 'admin' };
    const storageScope = { kind: 'agent_grant_scope' as const, scope: 'storage' };
    for (const at of ['encryption', 'storage'] as const) {
      expectValidatorParity(withRule({ match: 'any', conditions: [admin, group] }, at), true);
      expectValidatorParity(withRule({ match: 'any', conditions: [admin, storageScope, group] }, at), true);
      expectValidatorParity(withRule({ match: 'any', conditions: [group] }, at), false);
      expectValidatorParity(withRule({ match: 'any', conditions: [storageScope, group] }, at), false);
      expectValidatorParity(withRule({ match: 'all', conditions: [admin, group] }, at), false);
    }
  });

  it('rejects gated Cloudflare public-results claims on both validators', () => {
    const gatedPublicResults = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    gatedPublicResults.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    gatedPublicResults.results.visibility = 'public_full_if_storage_public';
    expectValidatorParity(gatedPublicResults, false);

    const publicReadResults = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    publicReadResults.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    publicReadResults.encryption = { mode: 'none' };
    publicReadResults.storage.payloadAccessControl = { gate: 'none', encryption: 'none' };
    publicReadResults.results.visibility = 'public_full_if_storage_public';
    expectValidatorParity(publicReadResults, true);

    const conditionGatedPublicResults = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    conditionGatedPublicResults.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    conditionGatedPublicResults.encryption = { mode: 'none' };
    conditionGatedPublicResults.storage.payloadAccessControl = {
      gate: 'none',
      encryption: 'none',
      accessConditions: {
        match: 'any',
        conditions: [{ kind: 'worker_role', role: 'reviewer' }],
      },
    };
    conditionGatedPublicResults.results.visibility = 'public_full_if_storage_public';
    expectValidatorParity(conditionGatedPublicResults, false);

    const encryptedPublicResults = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    encryptedPublicResults.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    encryptedPublicResults.encryption = { mode: 'lit' };
    expectValidatorParity(encryptedPublicResults, false);
  });

  it('keeps anonymous group discovery aligned with canonical public and private modes', () => {
    const publicProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    publicProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    publicProfile.encryption = { mode: 'none' };
    publicProfile.storage.payloadAccessControl = { gate: 'none', encryption: 'none' };
    publicProfile.results.visibility = 'public_full_if_storage_public';
    publicProfile.export.scope = 'all_session';
    const publicConfig = {
      sessionModeProfile: publicProfile,
      storageProfile: compileSessionModeProfile(publicProfile).storageProfile,
      groupCreationPolicy: 'admin_only',
    };
    expect(sessionModeAllowsAnonymousWorkerGroupDiscovery(publicProfile)).toBe(true);
    expect(workerConfigAllowsAnonymousGroupDiscovery(publicConfig)).toBe(true);

    const privateProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    const privateConfig = {
      sessionModeProfile: privateProfile,
      storageProfile: compileSessionModeProfile(privateProfile).storageProfile,
      groupCreationPolicy: 'participants',
    };
    expect(sessionModeAllowsAnonymousWorkerGroupDiscovery(privateProfile)).toBe(false);
    expect(workerConfigAllowsAnonymousGroupDiscovery(privateConfig)).toBe(false);
  });

  it('rejects otherwise valid mutations that retain a named preset id', () => {
    const mutatedFast = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    mutatedFast.export.scope = 'all_session';
    const mutatedDecentralized = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    mutatedDecentralized.results.visibility = 'participant_aggregate';

    for (const profile of [mutatedFast, mutatedDecentralized]) {
      expect(validateSessionModeProfile(profile).issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: 'preset', code: 'preset_profile_mismatch' })]),
      );
      expect(validateDeploymentModeValues({ sessionModeProfile: profile })).toEqual({
        ok: false,
        path: 'sessionModeProfile.preset',
      });
      expect(validateWorkerConfigModeValues({ sessionModeProfile: profile })).toEqual({
        ok: false,
        path: 'sessionModeProfile.preset',
      });
    }
  });

  it('enforces the same 128-character access-condition text boundary', () => {
    const withCondition = (condition: SessionModeAccessConditionDocument['conditions'][number]) => {
      const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
      profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
      profile.encryption.accessConditions = {
        match: 'any',
        conditions: [condition],
      };
      return profile;
    };

    for (const condition of [
      { kind: 'worker_role', role: 'r'.repeat(128) } as const,
      { kind: 'agent_grant_scope', scope: 's'.repeat(128) } as const,
    ]) {
      expectValidatorParity(withCondition(condition), true);
    }
    for (const condition of [
      { kind: 'worker_role', role: 'r'.repeat(129) } as const,
      { kind: 'agent_grant_scope', scope: 's'.repeat(129) } as const,
    ]) {
      expectValidatorParity(withCondition(condition), false);
    }
  });

  it('rejects empty, null, and array nested profiles', () => {
    for (const profile of [{}, null, []]) {
      expectValidatorParity(profile, false);
    }
  });
});

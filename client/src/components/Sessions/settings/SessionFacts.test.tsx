import React from 'react';
import { render, screen } from '@testing-library/react';

import { rememberDirectorySession } from '../../../utilities/session/knownSessionsFile';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../../utilities/session/sessionModeProfile';
import {
  buildSessionConsoleUrl,
  buildSessionAboutUrl,
  buildSessionFacts,
  describeSessionRole,
  publicSessionSettings,
  SessionFactsCard,
} from './SessionFacts';

const mockReadRelease = jest.fn();
jest.mock('../../../domains/worker/workerRelease', () => ({
  ...(jest.requireActual('../../../domains/worker/workerRelease') as object),
  readWorkerReleaseLabel: (...args: unknown[]) => mockReadRelease(...args),
}));

const ORIGINAL = '0x1b00000000000000000000000000000000008876';
const CO_ADMIN = '0x5600000000000000000000000000000000004ae0';
const THIRD = '0x9c000000000000000000000000000000000021f3';
const WORKER = 'https://town-hall.example.workers.dev';

const workerConfig = (overrides: Record<string, unknown> = {}) => ({
  slug: 'town-hall',
  adminAddress: ORIGINAL,
  adminAddresses: [CO_ADMIN, THIRD],
  corsWorkerUrl: WORKER,
  sessionInfo: 'How should the town library set its opening hours?',
  groupCreationPolicy: 'participants',
  interviewModeEnabled: true,
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
  ...overrides,
});

// A session whose answers are stored as they are, unless someone encrypts one.
const unencrypted = () => {
  const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
  profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
  profile.storage.payloadAccessControl = { ...profile.storage.payloadAccessControl!, encryption: 'none' };
  profile.encryption = { mode: 'none' };
  return profile;
};

const factsOf = (config: unknown, release = '') =>
  Object.fromEntries(buildSessionFacts(config, release).map((fact) => [fact.key, fact.value]));

describe('buildSessionFacts', () => {
  beforeEach(() => {
    mockReadRelease.mockResolvedValue('0.9.61');
  });

  it('says who runs the session, where it runs, and its rules, in the words of its sections', () => {
    const facts = buildSessionFacts(workerConfig(), '0.9.61');
    expect(facts.map((fact) => fact.label)).toEqual([
      'Admins',
      'Runs on',
      'Access and identity',
      'Results visibility',
      'Participation',
      'Groups',
    ]);
    const values = factsOf(workerConfig(), '0.9.61');
    expect(values.admins).toBe('0x1b00…8876 and 2 others');
    expect(values.hosting).toBe('Session Worker on Cloudflare · 0.9.61');
    expect(values.access).toBe('Passkey sign-in · encrypted by Session Worker');
    expect(factsOf(workerConfig({ sessionModeProfile: unencrypted() })).access).toBe('Passkey sign-in · not encrypted');
    expect(values.participation).toBe('Voice interviews and AI prefill on');
    expect(values.groups).toBe('Anyone creates groups');
  });

  it('names one admin alone, and counts one other in the singular', () => {
    expect(factsOf(workerConfig({ adminAddresses: [] })).admins).toBe('0x1b00…8876');
    expect(factsOf(workerConfig({ adminAddresses: [CO_ADMIN] })).admins).toBe('0x1b00…8876 and 1 other');
    // The creator listed again among the co-admins is one admin.
    expect(factsOf(workerConfig({ adminAddresses: [ORIGINAL.toUpperCase()] })).admins).toBe('0x1b00…8876');
  });

  it('does not call answers unencrypted where each one may be encrypted', () => {
    const optional = { responseFieldEncryption: { mode: 'optional', version: 1 } };
    expect(factsOf(workerConfig({ ...optional, sessionModeProfile: unencrypted() })).access).toBe(
      'Passkey sign-in · not encrypted · each answer can be encrypted',
    );
    // A session that encrypts everything already says so.
    expect(factsOf(workerConfig(optional)).access).toBe('Passkey sign-in · encrypted by Session Worker');
  });

  it('gives a private session’s way in only the lines its settings hold', () => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    const shell = {
      slug: 'town-hall',
      corsWorkerUrl: WORKER,
      sessionModeProfile: profile,
      privateSession: 'invite_required',
    };
    expect(buildSessionFacts(shell).map((fact) => fact.key)).toEqual(['hosting', 'access', 'results']);
  });

  it('leaves out what a mode profile it can’t read would decide', () => {
    const unknown = workerConfig({ sessionModeProfile: { profileVersion: 1, authority: { mode: 'other' } } });
    expect(buildSessionFacts(unknown).map((fact) => fact.key)).toEqual(['admins', 'participation', 'groups']);
    expect(buildSessionFacts(workerConfig({ sessionModeProfile: undefined })).map((fact) => fact.key)).toEqual([
      'admins',
      'participation',
      'groups',
    ]);
  });

  it('names an on-chain session’s registry admin, never its Worker-side lists', () => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    const config = {
      slug: 'town-hall',
      adminAddress: CO_ADMIN,
      sessionModeProfile: profile,
      __registry: { adminAddress: THIRD, registryChainId: 11155111 },
    };
    expect(factsOf(config).admins).toBe('0x9c00…21f3');
    expect(describeSessionRole(config, THIRD)).toBe('You’re the registry admin.');
    expect(describeSessionRole(config, CO_ADMIN)).toBe('');
  });
});

describe('describeSessionRole', () => {
  it('names the creator, a co-admin, and no one else', () => {
    expect(describeSessionRole(workerConfig(), ORIGINAL.toUpperCase())).toBe('You’re the original admin.');
    expect(describeSessionRole(workerConfig(), CO_ADMIN)).toBe('You’re a full admin.');
    expect(describeSessionRole(workerConfig(), '0x00000000000000000000000000000000000000cc')).toBe('');
    expect(describeSessionRole(workerConfig(), '')).toBe('');
  });
});

describe('publicSessionSettings', () => {
  it('keeps only what the Worker shows anyone, and the registry’s facts', () => {
    const config = {
      ...workerConfig(),
      __registry: { adminAddress: THIRD },
      privateSession: 'invite_required',
      agentHttp: { enabled: true },
      ai: { models: { fast: { model: 'm' } }, providers: { custom: { url: 'https://example.org/ai' } } },
      openaiApiKey: 'not-shown',
    };
    const settings = publicSessionSettings(config);
    expect(settings).not.toHaveProperty('agentHttp');
    expect(settings).not.toHaveProperty('openaiApiKey');
    expect(settings.ai).toEqual({ models: { fast: { model: 'm' } } });
    expect(settings).toMatchObject({ adminAddress: ORIGINAL, __registry: { adminAddress: THIRD } });
    expect(settings.privateSession).toBe('invite_required');
  });
});

describe('buildSessionAboutUrl', () => {
  it('links a Worker-hosted session’s page with its Worker, and an on-chain one’s without', () => {
    expect(buildSessionAboutUrl('town-hall', workerConfig())).toMatch(
      /\/session\/town-hall\/about\?worker=https%3A%2F%2Ftown-hall\.example\.workers\.dev$/,
    );
    const onChain = {
      slug: 'town-hall',
      corsWorkerUrl: WORKER,
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED),
    };
    expect(buildSessionAboutUrl('town-hall', onChain)).toMatch(/\/session\/town-hall\/about$/);
  });
});

describe('SessionFactsCard', () => {
  beforeEach(() => {
    mockReadRelease.mockResolvedValue('0.9.61');
  });

  it('shows a participant the description and the facts, with the Worker release once read', async () => {
    render(<SessionFactsCard sessionSlug="town-hall" sessionConfig={workerConfig()} description="About the library" />);
    expect(screen.getByText('About the library')).toBeInTheDocument();
    expect(await screen.findByText('Session Worker on Cloudflare · 0.9.61')).toBeInTheDocument();
    expect(mockReadRelease).toHaveBeenCalledWith(WORKER, 'town-hall', undefined);
    expect(screen.queryByRole('link', { name: 'Open console' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open page' }).getAttribute('href')).toContain('/session/town-hall/about');
  });

  it('shows an admin their role first and a way to the console', async () => {
    render(<SessionFactsCard sessionSlug="town-hall" sessionConfig={workerConfig()} account={CO_ADMIN} />);
    expect(screen.getByText('You’re a full admin.')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Open console' });
    expect(link.getAttribute('href')).toContain('/admin?sessionSlug=town-hall&worker=');
    await screen.findByText('Session Worker on Cloudflare · 0.9.61');
  });
});

it('shortens admin links only for the matching session and Worker', () => {
  const sessionId = '0x' + 'b'.repeat(32);
  const slug = 'registered-hall';
  rememberDirectorySession(slug, { worker: WORKER, sessionId });
  const config = workerConfig({ slug, sessionId, corsWorkerUrl: WORKER });
  expect(new URL(buildSessionConsoleUrl(slug, config)).pathname).toBe('/session/registered-hall/admin');
  for (const other of [
    { sessionId: '0x' + 'c'.repeat(32) },
    { sessionId: '' },
    { corsWorkerUrl: 'https://other.example' },
  ]) {
    expect(new URL(buildSessionConsoleUrl(slug, { ...config, ...other })).pathname).toBe('/admin');
  }
});

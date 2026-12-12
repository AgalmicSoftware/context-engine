import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';

import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../../utilities/session/sessionModeProfile';
import { heldSessionToken } from '../../../utilities/worker/workerAuthTokenCache';
import SessionSettingsPage from './SessionSettingsPage';

const mockFetchBootstrap = jest.fn();
const mockUpsertBootstrap = jest.fn();
jest.mock('../../../utilities/session/sessionWorkerDiscovery', () => ({
  ...(jest.requireActual('../../../utilities/session/sessionWorkerDiscovery') as object),
  fetchWorkerCanonicalSessionBootstrap: (...args: unknown[]) => mockFetchBootstrap(...args),
}));
jest.mock('../../../utilities/session/sessionWorkerConfigCache', () => ({
  ...(jest.requireActual('../../../utilities/session/sessionWorkerConfigCache') as object),
  upsertWorkerCanonicalSessionBootstrap: (...args: unknown[]) => mockUpsertBootstrap(...args),
}));
jest.mock('../setup/ContextSourcesPanel', () => ({ __esModule: true, default: () => null }));

const ADMIN = '0x00000000000000000000000000000000000000aa';
const MEMBER = '0x00000000000000000000000000000000000000cc';
const WORKER = 'https://town-hall.example.workers.dev';
const SESSION_ID = `0x${'3d'.repeat(16)}`;

// What a private session's member was given with their sign-in.
const memberConfig = {
  slug: 'town-hall',
  sessionId: SESSION_ID,
  adminAddress: ADMIN,
  corsWorkerUrl: WORKER,
  sessionName: 'Town hall',
  sessionInfo: 'For members of the residents’ association.',
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
};
// What the Worker sends anyone without one.
const shell = {
  config: {
    slug: 'town-hall',
    sessionName: 'Town hall',
    privateSession: 'invite_required',
    sessionModeProfile: memberConfig.sessionModeProfile,
  },
  configRevision: 'rev-1',
  sessionId: SESSION_ID,
  sessionSlug: 'town-hall',
  workerOrigin: WORKER,
};

const renderAbout = () =>
  render(
    <SessionSettingsPage
      about
      account={MEMBER}
      loginComplete
      toggleLoginModal={jest.fn()}
      sessionSlug="town-hall"
      sessionConfig={memberConfig}
      workerOrigin={WORKER}
      fetchImpl={jest.fn(async () => new Response('{}', { status: 404 })) as unknown as typeof fetch}
    />,
  );

describe('Session settings on a private session', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('asks the Worker for the whole config with the sign-in this tab holds', async () => {
    mockFetchBootstrap.mockResolvedValue({ ...shell, config: { ...memberConfig } });
    renderAbout();
    await waitFor(() => expect(mockFetchBootstrap).toHaveBeenCalled());
    expect(mockFetchBootstrap).toHaveBeenCalledWith(expect.objectContaining({ memberToken: heldSessionToken }));
  });

  it('keeps the whole config when the Worker sends only the private session’s shell', async () => {
    mockFetchBootstrap.mockResolvedValue(shell);
    renderAbout();
    await waitFor(() => expect(mockFetchBootstrap).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.getByTestId('ce-session-about-admins')).toHaveTextContent(ADMIN);
    expect(screen.getByText(memberConfig.sessionInfo)).toBeInTheDocument();
    expect(mockUpsertBootstrap).not.toHaveBeenCalled();
  });
});

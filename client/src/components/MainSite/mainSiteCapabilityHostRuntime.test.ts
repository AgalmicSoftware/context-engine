import { waitFor } from '@testing-library/react';
import { cloneSessionModePreset } from '../../utilities/session/sessionModeProfile';
import * as tokenCache from '../../utilities/worker/workerAuthTokenCache';
import type { AppShell } from './AppShell';
import { initializeMainSiteWorkerCanonicalCachesForGroup } from './mainSiteCapabilityHostRuntime';

const WORKER_CONFIG = {
  slug: 'worker-init',
  sessionId: `0x${'44'.repeat(16)}`,
  sessionIdHex: `0x${'44'.repeat(16)}`,
  corsWorkerUrl: 'https://worker-init.example/',
  storageProfile: {
    backend: 'cloudflare',
    resources: { questions: 'active', surveys: 'active', responses: 'active' },
    payloadAccessControl: { gate: 'none', encryption: 'none' },
  },
  sessionModeProfile: {
    ...cloneSessionModePreset('fast_cheap_cloudflare'),
    preset: 'custom',
    storage: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } },
    encryption: { mode: 'none' },
  },
};

const createHost = (loadResponses: () => Promise<void>) => {
  const state: Record<string, unknown> = { isResponsesCacheReady: false };
  const host = {
    state,
    getCacheSessionCfg: () => WORKER_CONFIG,
    startCacheReinitRun: () => 1,
    isCacheReinitRunActive: () => true,
    setReadinessStateIfChanged: jest.fn((patch: Record<string, unknown>, callback?: () => void) => {
      Object.assign(state, patch);
      callback?.();
    }),
    checkAllCachesReady: jest.fn(),
    initializeQuestionCacheForGroup: jest.fn(async (_slug: string) => {}),
    initializeSbtCacheForGroup: jest.fn(async () => {}),
    initializeSurveyCacheForGroup: jest.fn(async () => {}),
    startSbtEventListenerForGroup: jest.fn(),
    fetchQuestionResponsesChunkedForGroup: jest.fn(loadResponses),
  };
  return host;
};

describe('initializeMainSiteWorkerCanonicalCachesForGroup', () => {
  it('starts the first Worker read without waiting for another code chunk', async () => {
    const host = createHost(async () => {});

    const initialization = initializeMainSiteWorkerCanonicalCachesForGroup(
      host as unknown as AppShell,
      'worker-init',
      {},
      jest.fn(),
    );

    expect(host.initializeQuestionCacheForGroup).toHaveBeenCalledWith('worker-init');
    await expect(initialization).resolves.toBe(true);
  });

  it('leaves saved answers unready without blaming the questions when the Worker response load fails', async () => {
    const host = createHost(async () => {
      throw new Error('Response listing failed');
    });
    const logError = jest.fn();

    await initializeMainSiteWorkerCanonicalCachesForGroup(
      host as unknown as AppShell,
      'worker-init',
      { resetReadiness: true },
      logError,
    );

    expect(logError).not.toHaveBeenCalled();
    expect(host.initializeSurveyCacheForGroup).toHaveBeenCalledTimes(1);
    expect(host.state).toMatchObject({
      isSurveyCacheReady: true,
      isSBTCacheReady: true,
      isResponsesCacheReady: false,
      questionCacheInitializationError: false,
      surveyCacheInitializationError: false,
    });
  });

  it('leaves saved answers unready with error flags when the Worker question load fails', async () => {
    const host = createHost(async () => {});
    host.initializeQuestionCacheForGroup.mockRejectedValueOnce(new Error('Question listing failed'));
    const logError = jest.fn();

    await initializeMainSiteWorkerCanonicalCachesForGroup(
      host as unknown as AppShell,
      'worker-init',
      { resetReadiness: true },
      logError,
    );

    expect(logError).toHaveBeenCalled();
    expect(host.state).toMatchObject({
      isQuestionCacheReady: true,
      isSurveyCacheReady: true,
      isSBTCacheReady: true,
      isResponsesCacheReady: false,
      questionCacheInitializationError: true,
      surveyCacheInitializationError: true,
    });
  });

  it('loads the questions again once a later sign-in succeeds', async () => {
    const host = createHost(async () => {});
    host.initializeQuestionCacheForGroup.mockRejectedValueOnce(new Error('Sign-in failed'));
    await initializeMainSiteWorkerCanonicalCachesForGroup(host as unknown as AppShell, 'worker-init', {}, jest.fn());
    expect(host.state.questionCacheInitializationError).toBe(true);

    // A sign-in to another session must not make this one ask for its own.
    const heldToken = jest.spyOn(tokenCache, 'heldSessionToken').mockReturnValue('');
    window.dispatchEvent(new Event('ce:worker-session-token'));
    expect(host.initializeQuestionCacheForGroup).toHaveBeenCalledTimes(1);

    heldToken.mockReturnValue('token');
    window.dispatchEvent(new Event('ce:worker-session-token'));
    await waitFor(() => expect(host.state.questionCacheInitializationError).toBe(false));
    expect(heldToken).toHaveBeenLastCalledWith(WORKER_CONFIG.corsWorkerUrl, 'worker-init');

    window.dispatchEvent(new Event('ce:worker-session-token'));
    expect(host.initializeQuestionCacheForGroup).toHaveBeenCalledTimes(2);
  });
});

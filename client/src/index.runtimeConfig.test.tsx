import React from 'react';

const mockRender = jest.fn();
const mockCreateRoot = jest.fn<(typeof import('react-dom/client'))['createRoot']>(() => ({
  render: mockRender,
  unmount: jest.fn(),
}));

jest.mock('react-dom/client', () => ({
  createRoot: (...args: Parameters<typeof mockCreateRoot>) => mockCreateRoot(...args),
}));

jest.mock('react-router-dom', () => ({
  BrowserRouter: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('utilities/logging.js', () => ({
  initLogging: jest.fn(),
}));

jest.mock('components/App', () => ({
  __esModule: true,
  default: () => null,
}));

type RuntimeGlobals = typeof globalThis & {
  CE_RPC_TESTING_MODE?: boolean;
  CE_SESSION_SCAN_SCOPE?: string;
  CE_SESSION_SCAN_SLUGS?: string[];
  __CE_DID_LOG_RPC_TESTING_MODE__?: boolean;
};

describe('browser runtime config entrypoint', () => {
  const runtimeGlobals = globalThis as RuntimeGlobals;

  beforeEach(() => {
    jest.resetModules();
    mockCreateRoot.mockClear();
    mockRender.mockClear();
    document.body.innerHTML = '<div id="root"></div>';
    window.history.replaceState({}, '', '/?ceRpcTestingMode=1&ceSessionScanSlugs=alpha,beta');
    delete runtimeGlobals.CE_RPC_TESTING_MODE;
    delete runtimeGlobals.CE_SESSION_SCAN_SCOPE;
    delete runtimeGlobals.CE_SESSION_SCAN_SLUGS;
    delete runtimeGlobals.__CE_DID_LOG_RPC_TESTING_MODE__;
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
    delete runtimeGlobals.CE_RPC_TESTING_MODE;
    delete runtimeGlobals.CE_SESSION_SCAN_SCOPE;
    delete runtimeGlobals.CE_SESSION_SCAN_SLUGS;
    delete runtimeGlobals.__CE_DID_LOG_RPC_TESTING_MODE__;
  });

  it('applies URL runtime overrides before rendering the application', () => {
    let runtimeAtRender: Pick<
      RuntimeGlobals,
      'CE_RPC_TESTING_MODE' | 'CE_SESSION_SCAN_SCOPE' | 'CE_SESSION_SCAN_SLUGS'
    > = {};
    mockRender.mockImplementationOnce(() => {
      runtimeAtRender = {
        CE_RPC_TESTING_MODE: runtimeGlobals.CE_RPC_TESTING_MODE,
        CE_SESSION_SCAN_SCOPE: runtimeGlobals.CE_SESSION_SCAN_SCOPE,
        CE_SESSION_SCAN_SLUGS: runtimeGlobals.CE_SESSION_SCAN_SLUGS,
      };
    });

    jest.isolateModules(() => {
      require('./index');
    });

    const rootCalls: ReadonlyArray<readonly unknown[]> = mockCreateRoot.mock.calls;
    expect(rootCalls).toContainEqual([document.getElementById('root')]);
    expect(runtimeAtRender).toEqual({
      CE_RPC_TESTING_MODE: true,
      CE_SESSION_SCAN_SCOPE: 'list',
      CE_SESSION_SCAN_SLUGS: ['alpha', 'beta'],
    });
  });

  it('takes a link’s group invite out of the address before the router reads it', () => {
    window.history.replaceState({}, '', '/session/alpha?joinGroup=g1#prefill=x&groupInvite=gp%3Ariver%20stone');
    let addressAtRender = '';
    mockRender.mockImplementationOnce(() => {
      addressAtRender = `${window.location.search}${window.location.hash}`;
    });
    let held: string | undefined;
    jest.isolateModules(() => {
      require('./index');
      const { readAutoJoinLink } = require('./domains/worker/workerGroupAutoJoinIntent');
      const context = { sessionSlug: 'alpha', sessionId: `0x${'1'.repeat(32)}`, workerUrl: 'https://worker.example' };
      held = readAutoJoinLink('/session/alpha?joinGroup=g1', context)?.token;
    });

    expect(addressAtRender).toBe('?joinGroup=g1#prefill=x');
    expect(held).toBe('gp:river stone');
  });

  it('loads copied answers out of the address before the application renders', async () => {
    window.history.replaceState({}, '', '/session/meadow-forum#answers=paste&groupInvite=kept');
    jest.isolateModules(() => {
      require('./index');
    });
    // The answers part has left the address at once; the render waits for the load.
    expect(window.location.hash).not.toContain('answers=');
    expect(mockRender).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockRender).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem('ce:answersHandoff:note') || '')).toEqual({ kind: 'paste', error: '' });
    sessionStorage.clear();
  });
});

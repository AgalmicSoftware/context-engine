'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { ethers } = require('ethers');
const registryAbi = require('../client/src/contractsABI/SESSION_REGISTRY_ABI.json');
const contracts = require('../client/src/variables/contracts.json');

const {
  STATIC_FILES,
  checkStaticFiles,
  DEFAULT_ROUTE_PROBES,
  DEFAULT_ROUTES,
  DEFAULT_ROUTE_TEXT,
  compactSmokeSummary,
  dismissOnboardingIfPresent,
  findMissingExpectedText,
  installDemoWorkerFixtureRoutes,
  installLocalSmokeFixtureRoutes,
  isAllowedConsoleIssue,
  isAllowedFailedRequest,
  isDemoReadyInterviewRoute,
  isDemoStorageListFixtureRequest,
  isExpectedLoadedMediaAbort,
  isLocalSmokeBaseUrl,
  normalizeBaseUrl,
  normalizeLayoutProbeSelectors,
  normalizeRoutes,
  probeBenchmarkReportFrame,
  probeSessionSetup,
  resolveViewport,
  routeUrl,
  runRouteProbe,
  summarizeFailures,
} = require('./vite-navigation-smoke');

test('default navigation smoke covers session setup, Docs, its legacy contracts alias, and benchmarks', () => {
  assert.ok(DEFAULT_ROUTES.includes('/new'));
  assert.equal(DEFAULT_ROUTE_PROBES['/new'], probeSessionSetup);
  assert.deepEqual(DEFAULT_ROUTE_TEXT['/session/new'], ['New session']);
  assert.equal(DEFAULT_ROUTE_PROBES['/benchmarks'], probeBenchmarkReportFrame);
  assert.ok(findMissingExpectedText('Loading Session...', DEFAULT_ROUTE_TEXT['/session/demo']).length > 0);
  assert.deepEqual(findMissingExpectedText('Demo Session Groups Join or Create Results View', DEFAULT_ROUTE_TEXT['/session/demo']), []);
  assert.ok(DEFAULT_ROUTES.includes('/session/demo/questions'));
  assert.deepEqual(DEFAULT_ROUTE_TEXT['/session/demo/questions'], ['Questions', 'Results', 'Existential risk from AI justifies extraordinary precautions.']);
  assert.ok(DEFAULT_ROUTES.includes('/docs'));
  assert.ok(DEFAULT_ROUTES.includes('/contracts'));
  assert.ok(DEFAULT_ROUTES.includes('/benchmarks'));
  assert.deepEqual(DEFAULT_ROUTE_TEXT['/docs'], ['Docs']);
  assert.deepEqual(DEFAULT_ROUTE_TEXT['/contracts'], ['Docs']);
  assert.equal(DEFAULT_ROUTE_TEXT['/benchmarks'], undefined);
});

test('default navigation smoke checks removed standalone pages use the normal not-found view', () => {
  for (const route of ['/debate', '/beta', '/contributors', '/matrix', '/demos']) {
    assert.ok(DEFAULT_ROUTES.includes(route));
    assert.deepEqual(DEFAULT_ROUTE_TEXT[route], ['Page not found', `Path: ${route}`]);
  }
});

test('session setup probe finds every section and opens one from its caret', async () => {
  const expanded = new Map();
  const seen = [];
  const page = {
    getByTestId: (testId) => {
      if (testId === 'ce-onboarding-overlay') {
        return { count: async () => 0 };
      }
      seen.push(testId);
      return {
        waitFor: async ({ state, timeout }) => {
          assert.equal(state, 'visible');
          assert.equal(timeout, 1234);
        },
        click: async () => {
          expanded.set(testId, 'true');
        },
        getAttribute: async (name) => {
          assert.equal(name, 'aria-expanded');
          return expanded.get(testId) || 'false';
        },
      };
    },
  };

  assert.deepEqual(await probeSessionSetup(page, { timeoutMs: 1234 }), []);
  assert.deepEqual(seen, [
    'ce-setup-section-basics',
    'ce-setup-section-context',
    'ce-setup-section-questions',
    'ce-setup-section-groups',
    'ce-setup-section-participation',
    'ce-setup-section-results',
    'ce-setup-section-access',
    'ce-setup-section-hosting',
    'ce-setup-section-ai',
    'ce-wizard-publish',
    'ce-setup-more-hosting',
  ]);
  assert.equal(expanded.get('ce-setup-more-hosting'), 'true');
});

test('session setup probe reports a section that does not render', async () => {
  const page = {
    getByTestId: (testId) => ({
      count: async () => 0,
      waitFor: async () => {
        if (testId === 'ce-setup-section-access') throw new Error('timeout');
      },
      click: async () => {},
      getAttribute: async () => 'true',
    }),
  };

  assert.deepEqual(await probeSessionSetup(page, { timeoutMs: 5 }), ['setup section access did not render']);
});

test('normalizeBaseUrl keeps the app origin and removes path/search/hash drift', () => {
  assert.equal(normalizeBaseUrl('http://localhost:3000/foo?bar=baz#hash'), 'http://localhost:3000');
});

test('normalizeRoutes accepts comma-separated routes and adds leading slashes', () => {
  assert.deepEqual(normalizeRoutes('session/demo, /admin'), ['/session/demo', '/admin']);
});

test('resolveViewport supports the maintained mobile smoke alias', () => {
  assert.deepEqual(resolveViewport('mobile'), { width: 390, height: 844 });
  assert.deepEqual(resolveViewport('desktop'), { width: 1440, height: 1000 });
});

test('demo Worker smoke fixtures are local-only and match exact storage-list resources', () => {
  assert.equal(isLocalSmokeBaseUrl('http://127.0.0.1:3100'), true);
  assert.equal(isLocalSmokeBaseUrl('http://localhost:3100/path'), true);
  assert.equal(isLocalSmokeBaseUrl('https://contextengine.xyz'), false);

  assert.equal(
    isDemoStorageListFixtureRequest(
      'https://ce-demo-sh-481bb6cd0a81.agalmic.workers.dev/storage/list?resource=questions&limit=100',
    ),
    true,
  );
  assert.equal(
    isDemoStorageListFixtureRequest(
      'https://ce-demo-sh-481bb6cd0a81.agalmic.workers.dev/storage/read?id=question-1',
    ),
    false,
  );
  assert.equal(
    isDemoStorageListFixtureRequest(
      'https://ce-demo-sh-481bb6cd0a81.agalmic.workers.dev/storage/list?resource=groups&limit=100',
    ),
    false,
  );
  const docsUrl = 'https://ce-demo-sh-481bb6cd0a81.agalmic.workers.dev/storage/list?resource=docsContext';
  assert.equal(isDemoStorageListFixtureRequest(`${docsUrl}&role=context`), true);
  assert.equal(isDemoStorageListFixtureRequest(`${docsUrl}&role=other`), false);
  assert.equal(
    isDemoStorageListFixtureRequest('https://other-worker.example/storage/list?resource=questions'),
    false,
  );
});

test('demo interview ready fixture requires the explicit Worker discovery route', () => {
  const worker = encodeURIComponent('https://ce-demo-sh-481bb6cd0a81.agalmic.workers.dev');
  assert.equal(isDemoReadyInterviewRoute(`/session/demo?mode=interview&worker=${worker}`), true);
  assert.equal(isDemoReadyInterviewRoute('/session/demo?mode=interview'), false);
  assert.equal(isDemoReadyInterviewRoute(`/session/demo?mode=groupRecording&worker=${worker}`), false);
});

test('setup, removed standalone pages, and shared demo views receive the pinned default-cache fixture locally', async () => {
  for (const route of ['/new', '/session/new', '/session/new?mode=interview', '/debate', '/beta', '/contributors', '/matrix', '/demos', '/atlas', '/atlas/scenario', '/su/Franklin']) {
    const handlers = [];
    await installDemoWorkerFixtureRoutes({ route: async (pattern, handler) => handlers.push({ pattern, handler }) },
      'http://127.0.0.1:4173', route);
    assert.equal(handlers.length, 1, `${route} should isolate the unrelated demo cache`);
    assert.equal(handlers[0].pattern, 'https://ce-demo-sh-481bb6cd0a81.agalmic.workers.dev/storage/list?*');
    let response;
    await handlers[0].handler({
      request: () => ({ method: () => 'GET', url: () => 'https://ce-demo-sh-481bb6cd0a81.agalmic.workers.dev/storage/list?resource=questions&limit=100' }),
      fulfill: async (value) => { response = value; },
      fallback: async () => assert.fail('the pinned question list should use the fixture'),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(response.body), { items: [], listComplete: true });
    let fellBack = false;
    await handlers[0].handler({
      request: () => ({ method: () => 'POST', url: () => 'https://ce-demo-sh-481bb6cd0a81.agalmic.workers.dev/storage/list?resource=questions' }),
      fulfill: async () => assert.fail('the default-cache fixture must not intercept writes'),
      fallback: async () => { fellBack = true; },
    });
    assert.equal(fellBack, true);
  }
  assert.equal(DEFAULT_ROUTE_PROBES['/session/new'], probeSessionSetup);
});

test('local demo presence fixtures cover queryless reads and keep interview readiness scoped', async () => {
  const origin = 'https://ce-demo-sh-481bb6cd0a81.agalmic.workers.dev';
  const interviewRoute = `/session/demo?mode=interview&worker=${encodeURIComponent(origin)}`;
  for (const route of ['/session/demo', '/session/demo?mode=groupRecording', '/session/demo-2', interviewRoute]) {
    const handlers = [];
    await installDemoWorkerFixtureRoutes({ route: async (pattern, handler) => handlers.push({ pattern, handler }) },
      'http://127.0.0.1:4173', route);
    const capabilities = handlers.find(({ pattern }) => typeof pattern === 'function' && pattern(new URL(`${origin}/capabilities?slug=demo`)));
    assert(capabilities);
    assert.equal(capabilities.pattern(new URL(`${origin}/capabilities?slug=other`)), false);
    for (const method of ['GET', 'POST']) {
      const result = await capabilities.handler({
        request: () => ({ method: () => method }),
        fulfill: ({ json }) => json.type,
        fallback: () => 'fallback',
      });
      assert.equal(result, method === 'GET' ? 'ce_worker_capabilities' : 'fallback');
    }
    const presence = handlers.find(({ pattern }) => typeof pattern === 'function' && pattern(new URL(`${origin}/resource-presence`)));
    assert(presence, `${route} isolates the queryless resource-presence request`);
    assert(presence.pattern(new URL(`${origin}/resource-presence?session=demo`)));
    assert.equal(presence.pattern(new URL('https://other-worker.example/resource-presence')), false);
    assert.equal(presence.pattern(new URL(`${origin}/resource-presence-private`)), false);
    let response;
    await presence.handler({
      request: () => ({ method: () => 'GET' }),
      fulfill: async (value) => { response = value; },
      fallback: async () => assert.fail('the exact public presence read should use the fixture'),
    });
    assert.equal(JSON.parse(response.body).interview.ready, route === interviewRoute);
    let fellBack = false;
    await presence.handler({
      request: () => ({ method: () => 'POST' }),
      fulfill: async () => assert.fail('fixture must not intercept writes'),
      fallback: async () => { fellBack = true; },
    });
    assert.equal(fellBack, true);
  }
});

test('setup fixture preserves live Worker checks and unrelated session routes', async () => {
  const page = { route: async () => assert.fail('no fixture should be installed') };
  await installDemoWorkerFixtureRoutes(page, 'https://contextengine.sh', '/session/new');
  await installDemoWorkerFixtureRoutes(page, 'https://contextengine.sh', '/new');
  await installDemoWorkerFixtureRoutes(page, 'http://127.0.0.1:4173', '/session/new-project');
});

test('local navigation fixtures allow app assets and fail unmatched external requests', async () => {
  let handler;
  await installLocalSmokeFixtureRoutes({ addInitScript: async () => {}, route: async (pattern, callback) => {
    assert.equal(pattern, '**/*');
    handler = callback;
  } }, 'http://127.0.0.1:4173');
  for (const [url, expected] of [
    ['http://127.0.0.1:4173/assets/app.js', 'continue'],
    ['https://unconfigured.example.test/asset.png', 'blockedbyclient'],
    ['https://sepolia.optimism.io/unconfigured', 'blockedbyclient'],
    ['https://fonts.googleapis.com/css2?family=Unexpected', 'blockedbyclient'],
    ['https://ce-demo-sh-481bb6cd0a81.agalmic.workers.dev/unconfigured', 'blockedbyclient'],
  ]) {
    let action;
    await handler({
      request: () => ({ url: () => url, method: () => 'GET' }),
      continue: async () => { action = 'continue'; },
      abort: async (reason) => { action = reason; },
      fulfill: async () => assert.fail(`unconfigured fixture: ${url}`),
    });
    assert.equal(action, expected, url);
  }
  await installLocalSmokeFixtureRoutes({ route: async () => assert.fail('remote smoke remains live') }, 'https://app.example.test');
});

test('a known session renders from its normal link with read-only local smoke fixtures', async () => {
  const sessions = require('../client/src/variables/demo/demo_sessions.json');
  const { worker: origin, sessionId } = require('../known-sessions.json').eddy26;
  for (const route of ['/session/eddy26', '/session/eddy26?mode=questions']) {
    let handler;
    await installLocalSmokeFixtureRoutes({ addInitScript: async () => {}, route: async (_pattern, callback) => { handler = callback; } },
      'http://127.0.0.1:4173', route);
    const request = async (pathname, method = 'GET') => {
      let result;
      await handler({
        request: () => ({ url: () => origin + pathname, method: () => method }),
        continue: async () => assert.fail('the fixture must not read a deployed Worker'),
        abort: async (reason) => { result = { aborted: reason }; },
        fulfill: async (response) => { result = response.json; },
      });
      return result;
    };
    const bootstrap = await request('/session-config?slug=eddy26');
    assert.equal(bootstrap.ok, true);
    assert.equal(bootstrap.sessionSlug, 'eddy26');
    assert.equal(bootstrap.config.slug, 'eddy26');
    assert.equal(bootstrap.config.sessionId, sessionId);
    assert.equal(bootstrap.config.corsWorkerUrl, origin + '/');
    assert.deepEqual(bootstrap.config.sessionModeProfile, sessions['demo-sh'].sessionModeProfile);
    assert.deepEqual(await request('/storage/list?resource=questions'), { items: [], listComplete: true });
    assert.deepEqual(await request('/resource-presence'), { ok: true, interview: { ready: false } });
    assert.deepEqual(await request('/session-config?slug=another-session'), { aborted: 'blockedbyclient' });
    assert.deepEqual(await request('/storage/list?resource=private'), { aborted: 'blockedbyclient' });
    assert.deepEqual(await request('/session-config?slug=eddy26', 'POST'), { aborted: 'blockedbyclient' });
  }
});

test('the built site serves known-sessions.json and skill.md unchanged', async () => {
  const base = 'http://127.0.0.1:4173';
  const files = Object.fromEntries(
    Object.entries(STATIC_FILES).map(([route, file]) => [route, require('node:fs').readFileSync(file, 'utf8')]),
  );
  // Serves every file as it is, except one route given another body or status.
  const serve = (changed, body, status = 200) => async (url) => {
    const route = url.slice(base.length);
    assert.ok(route in files, url);
    if (route !== changed) return { ok: true, status: 200, text: async () => files[route] };
    return { ok: status === 200, status, text: async () => body };
  };
  assert.deepEqual(Object.keys(files), ['/known-sessions.json', '/skill.md']);
  assert.deepEqual(await checkStaticFiles(base, serve()), []);
  const known = files['/known-sessions.json'];
  for (const [body, status] of [['<!doctype html>', 200], [known.replace('eddy26', 'other'), 200], [known, 404]]) {
    assert.deepEqual(await checkStaticFiles(base, serve('/known-sessions.json', body, status)), [
      `/known-sessions.json: not served as known-sessions.json (status ${status})`,
    ]);
  }
  assert.deepEqual(await checkStaticFiles(base, serve('/skill.md', '<!doctype html>')), [
    '/skill.md: not served as client/public/agent-guide.md (status 200)',
  ]);
});

test('pinned Worker fixtures do not mask reads from unrelated routes', async () => {
  const origin = require('../known-sessions.json').eddy26.worker;
  for (const route of ['/about', '/eddy26', '/session/eddy26-2']) {
    let handler;
    await installLocalSmokeFixtureRoutes({ addInitScript: async () => {}, route: async (_pattern, callback) => { handler = callback; } },
      'http://127.0.0.1:4173', route);
    let aborted;
    await handler({
      request: () => ({ url: () => origin + '/session-config?slug=eddy26', method: () => 'GET' }),
      continue: async () => assert.fail('external requests remain isolated'),
      abort: async (reason) => { aborted = reason; },
      fulfill: async () => assert.fail('unrelated routes must not use the fixture'),
    });
    assert.equal(aborted, 'blockedbyclient');
  }
});

test('local navigation uses explicit asset fixtures and ABI-valid registry reads', async () => {
  let handler;
  await installLocalSmokeFixtureRoutes({ addInitScript: async () => {}, route: async (_pattern, callback) => { handler = callback; } }, 'http://127.0.0.1:4173');
  const request = async (url, method = 'GET', payload) => {
    let result;
    await handler({
      request: () => ({ url: () => url, method: () => method, postDataJSON: () => payload }),
      continue: async () => assert.fail('fixtures must never access the network'),
      abort: async (reason) => { result = { aborted: reason }; },
      fulfill: async (response) => { result = response; },
    });
    return result;
  };
  // The site serves its own fonts, so a request to Google Fonts is blocked like any other outside call.
  assert.deepEqual(await request('https://fonts.googleapis.com/css?family=Poppins:200,300,400,600,700,800'), { aborted: 'blockedbyclient' });
  const logo = await request('https://ethereum.org/images/assets/eth-diamond-glyph.png');
  assert.equal(logo.contentType, 'image/png');
  assert.match(logo.path, /client\/public\/favicon-32x32\.png$/);

  const capabilitiesUrl = 'https://demo-worker-030226.agalmic.workers.dev/capabilities?slug=';
  const capabilities = await request(capabilitiesUrl);
  assert.equal(capabilities.json.type, 'ce_worker_capabilities');
  assert.deepEqual(capabilities.json.features, []);
  assert.deepEqual(await request(capabilitiesUrl, 'POST'), { aborted: 'blockedbyclient' });
  assert.deepEqual(await request(capabilitiesUrl.replace('slug=', 'slug=private')), { aborted: 'blockedbyclient' });
  assert.deepEqual(await request(capabilitiesUrl.replace('demo-worker-030226', 'unknown-worker')), { aborted: 'blockedbyclient' });

  const registry = new ethers.utils.Interface(registryAbi);
  const to = contracts.sessionRegistryAddresses['11155420'];
  const rpcUrl = 'https://sepolia.optimism.io/';
  const read = async (name, args) => request(rpcUrl, 'POST', {
    jsonrpc: '2.0', id: 7, method: 'eth_call', params: [{ to, data: registry.encodeFunctionData(name, args) }, 'latest'],
  });
  const session = await read('getSessionBySlug', ['pe4']);
  assert.equal(session.json.id, 7);
  const tuple = registry.decodeFunctionResult('getSessionBySlug', session.json.result);
  assert.equal(tuple[0], 'pe4');
  assert.equal(tuple[1].toNumber(), 11155420);
  assert.deepEqual(JSON.parse(decodeURIComponent(tuple[2].split(',')[1])), { blockLimits: { start: 1 } });
  const gate = await read('getResourceGate', ['pe4', 'questionResponses']);
  assert.deepEqual(registry.decodeFunctionResult('getResourceGate', gate.json.result)[0], []);
  const fields = await read('getSessionFields', ['pe4', ['corsWorkerUrl', 'rpcUrl']]);
  assert.deepEqual(registry.decodeFunctionResult('getSessionFields', fields.json.result)[0], ['', '']);

  for (const payload of [
    { method: 'eth_sendRawTransaction', params: ['0x1234'] },
    { method: 'eth_call', params: [{ to: ethers.constants.AddressZero, data: registry.encodeFunctionData('getSessionCount') }] },
    { method: 'eth_getLogs', params: [{ address: ethers.constants.AddressZero }] },
    null,
  ]) {
    assert.equal((await request(rpcUrl, 'POST', payload)).aborted, 'blockedbyclient');
  }
  assert.equal((await read('getSessionBySlug', ['unconfigured-session'])).aborted, 'blockedbyclient');
});

test('local service-worker guard tolerates opaque frames and blocks registration elsewhere', async () => {
  let initScript;
  await installLocalSmokeFixtureRoutes({
    addInitScript: async (callback) => { initScript = callback; },
    route: async () => {},
  }, 'http://127.0.0.1:4173');
  const source = `(${initScript.toString()})();`;
  const opaqueNavigator = Object.defineProperty({}, 'serviceWorker', {
    get: () => { throw new Error('Service worker is disabled because the context is sandboxed'); },
  });
  assert.doesNotThrow(() => vm.runInNewContext(source, { navigator: opaqueNavigator }));
  assert.doesNotThrow(() => vm.runInNewContext(source, { navigator: {} }));

  let registered = false;
  const serviceWorker = { register: async () => { registered = true; } };
  vm.runInNewContext(source, { navigator: { serviceWorker } });
  await assert.rejects(serviceWorker.register('/worker.js'), /registration is disabled in local navigation smoke/);
  assert.equal(registered, false);
});

test('normalizeLayoutProbeSelectors keeps default browser layout checks and accepts overrides', () => {
  assert.ok(normalizeLayoutProbeSelectors().includes('[data-testid="ce-survey-submit"]'));
  assert.deepEqual(
    normalizeLayoutProbeSelectors('[data-testid="a"], [data-testid="b"]'),
    ['[data-testid="a"]', '[data-testid="b"]']
  );
  assert.deepEqual(
    normalizeLayoutProbeSelectors([' [data-testid="c"] ', '']),
    ['[data-testid="c"]']
  );
});

test('routeUrl joins normalized app URLs and routes', () => {
  assert.equal(routeUrl('http://127.0.0.1:3000', '/session/demo'), 'http://127.0.0.1:3000/session/demo');
});

test('runRouteProbe normalizes reported failures and fails closed on probe errors', async () => {
  const page = { marker: 'page' };
  const context = { route: '/session/demo-2' };

  assert.deepEqual(
    await runRouteProbe(page, async (receivedPage, receivedContext) => {
      assert.equal(receivedPage, page);
      assert.equal(receivedContext, context);
      return [' missing Breakdown guard ', '', null];
    }, context),
    ['missing Breakdown guard'],
  );
  assert.deepEqual(
    await runRouteProbe(page, async () => {
      throw new Error('results did not hydrate');
    }, context),
    ['results did not hydrate'],
  );
  assert.deepEqual(await runRouteProbe(page, null, context), []);
});

test('the benchmark probe fails when the title loads but the Wording control stays inert', async () => {
  let clicked = false;
  const frame = {
    getByText: () => ({ waitFor: async () => {} }),
    locator: () => ({ click: async () => { clicked = true; } }),
    getByRole: () => ({ waitFor: async () => { throw new Error('Model selector did not appear'); } }),
  };
  const failures = await probeBenchmarkReportFrame({ getByTestId: () => ({ contentFrame: () => frame }) });
  assert.equal(clicked, true);
  assert.match(failures[0], /Model selector did not appear/);
});

test('demo results probe dismisses first-run onboarding before clicking covered controls', async () => {
  const calls = [];
  const overlay = {
    count: async () => 1,
    getByRole: (role, options) => {
      assert.equal(role, 'button');
      assert.match('Skip', options.name);
      return { click: async () => calls.push('skip') };
    },
    waitFor: async (options) => calls.push(`wait:${options.state}:${options.timeout}`),
  };

  await dismissOnboardingIfPresent({ getByTestId: () => overlay }, { timeoutMs: 1234 });

  assert.deepEqual(calls, ['skip', 'wait:detached:1234']);
});

test('demo results probe leaves an already-complete onboarding state untouched', async () => {
  let lookedForSkip = false;
  const overlay = {
    count: async () => 0,
    getByRole: () => {
      lookedForSkip = true;
    },
  };

  await dismissOnboardingIfPresent({ getByTestId: () => overlay }, { timeoutMs: 1234 });

  assert.equal(lookedForSkip, false);
});

test('session smoke markers survive both resolving and loaded pe4 shell states', () => {
  const expectedText = DEFAULT_ROUTE_TEXT['/session/pe4'];
  const resolvingState = 'LOG IN Resolving pe4 Session... Questions – Answer or Add Groups – Join or Create Results – View or Save';
  const loadedState = 'LOG IN pe4 Loading... 0s 0 / 0 Groups Join or Create Results View';

  assert.deepEqual(expectedText, ['Groups', 'Results']);
  assert.deepEqual(findMissingExpectedText(resolvingState, expectedText), []);
  assert.deepEqual(findMissingExpectedText(loadedState, expectedText), []);
  assert.deepEqual(findMissingExpectedText('LOG IN pe4 Groups Join or Create', expectedText), ['Results']);
});

test('failed local chain probes are allowed without masking same-origin asset failures', () => {
  const baseUrl = 'http://127.0.0.1:3000';

  assert.equal(isAllowedFailedRequest('http://127.0.0.1:8545/', baseUrl), true);
  assert.equal(isAllowedFailedRequest('http://localhost:8545/', baseUrl), true);
  assert.equal(isAllowedFailedRequest('http://127.0.0.1:3000/src/main.tsx', baseUrl), false);
  assert.equal(isAllowedFailedRequest('http://cdn.example.test/chunk.js', baseUrl), false);
});

test('loaded media aborts are ignored without masking real request failures', () => {
  const loadedMediaUrls = ['http://127.0.0.1:3000/about-demo.mp4'];

  assert.equal(isExpectedLoadedMediaAbort({
    url: loadedMediaUrls[0],
    resourceType: 'media',
    failure: 'net::ERR_ABORTED',
  }, loadedMediaUrls), true);
  assert.equal(isExpectedLoadedMediaAbort({
    url: loadedMediaUrls[0],
    resourceType: 'media',
    failure: 'net::ERR_ABORTED',
  }, []), false);
  assert.equal(isExpectedLoadedMediaAbort({
    url: loadedMediaUrls[0],
    resourceType: 'media',
    failure: 'net::ERR_CONNECTION_REFUSED',
  }, loadedMediaUrls), false);
  assert.equal(isExpectedLoadedMediaAbort({
    url: loadedMediaUrls[0],
    resourceType: 'script',
    failure: 'net::ERR_ABORTED',
  }, loadedMediaUrls), false);
  assert.equal(isExpectedLoadedMediaAbort({
    url: 'http://127.0.0.1:3000/other.mp4',
    resourceType: 'media',
    failure: 'net::ERR_ABORTED',
  }, loadedMediaUrls), false);
});

test('console allowlist permits known dependency warnings but not app exceptions', () => {
  assert.equal(isAllowedConsoleIssue({ type: 'warning', text: 'React Router future flag warning' }), true);
  assert.equal(isAllowedConsoleIssue({ type: 'error', text: 'Warning: defaultProps warning' }), true);
  assert.equal(isAllowedConsoleIssue({ type: 'error', text: 'Failed to load resource: net::ERR_CONNECTION_REFUSED' }), true);
  assert.equal(isAllowedConsoleIssue({ type: 'error', text: 'TypeError: Cannot read properties of undefined' }), false);
});

test('console allowlist mirrors the failed-request exception for the optional local chain', () => {
  assert.equal(
    isAllowedConsoleIssue({
      type: 'error',
      text: "Access to fetch at 'http://127.0.0.1:8545/' from origin 'http://127.0.0.1:4173' has been blocked by CORS policy: No access control header.",
    }),
    true,
  );
  assert.equal(
    isAllowedConsoleIssue({
      type: 'error',
      text: "Access to fetch at 'http://127.0.0.1:4173/api' from origin 'http://127.0.0.1:4173' has been blocked by CORS policy",
    }),
    false,
  );
});

test('summarizeFailures catches Vite-sensitive render, style, and asset failures', () => {
  const failures = summarizeFailures([
    {
      route: '/session/demo',
      status: 200,
      rootChildren: 0,
      agentNoteLeft: true,
      bodyTextLength: 0,
      styleCount: 0,
      missingText: ['Session'],
      badResponses: [{ status: 404, url: 'http://127.0.0.1:3000/src/missing.js' }],
      unexpectedFailedRequests: [{
        resourceType: 'script',
        url: 'http://127.0.0.1:3000/src/main.tsx',
        failure: 'net::ERR_FAILED',
      }],
      unexpectedConsoleIssues: [{ type: 'error', text: 'TypeError: boom' }],
      pageErrors: ['ReferenceError: boom'],
      securityPolicyViolations: [
        { disposition: 'enforce', effectiveDirective: 'script-src-elem', blockedURI: 'inline', documentURI: 'about:srcdoc' },
        { disposition: 'report', effectiveDirective: 'connect-src', blockedURI: 'http://outside.example.test/', documentURI: '/session/demo' },
      ],
      routeProbeFailures: ['results did not hydrate'],
      layoutIssues: ['ce-survey-submit: visible text appears clipped'],
    },
  ]);

  assert.deepEqual(failures, [
    '/session/demo: #root rendered no children',
    '/session/demo: the note for AI agents is still on the page',
    '/session/demo: no visible body text',
    '/session/demo: no stylesheet/style tags detected',
    '/session/demo: missing expected text "Session"',
    '/session/demo: 404 http://127.0.0.1:3000/src/missing.js',
    '/session/demo: failed script http://127.0.0.1:3000/src/main.tsx (net::ERR_FAILED)',
    '/session/demo: console error: TypeError: boom',
    '/session/demo: page error: ReferenceError: boom',
    '/session/demo: CSP enforce script-src-elem: inline in about:srcdoc',
    '/session/demo: CSP report connect-src: http://outside.example.test/ in /session/demo',
    '/session/demo: route probe: results did not hydrate',
    '/session/demo: layout issue: ce-survey-submit: visible text appears clipped',
  ]);
});

test('compactSmokeSummary keeps success output focused on route health', () => {
  assert.deepEqual(compactSmokeSummary({
    baseUrl: 'http://127.0.0.1:3000',
    browserName: 'chromium',
    viewport: { width: 1440, height: 1000 },
    failures: [],
    results: [{
      route: '/session/demo',
      status: 200,
      rootChildren: 1,
      bodyTextLength: 20,
      bodyTextPreview: 'Session',
      styleCount: 3,
      failedRequests: [{ url: 'http://127.0.0.1:8545/' }],
      unexpectedFailedRequests: [],
      unexpectedConsoleIssues: [],
      pageErrors: [],
      routeProbeFailures: [],
      layoutIssues: [],
      missingText: [],
    }],
  }), {
    baseUrl: 'http://127.0.0.1:3000',
    browserName: 'chromium',
    viewport: { width: 1440, height: 1000 },
    routes: [{
      route: '/session/demo',
      status: 200,
      rootChildren: 1,
      bodyTextLength: 20,
      bodyTextPreview: 'Session',
      styleCount: 3,
      allowedLocalChainFailures: 1,
      unexpectedFailedRequests: 0,
      unexpectedConsoleIssues: 0,
      pageErrors: 0,
      securityPolicyViolations: 0,
      routeProbeFailures: 0,
      layoutIssues: 0,
      missingText: [],
    }],
    failures: [],
    scriptInjection: undefined,
  });
});

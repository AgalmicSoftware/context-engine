'use strict';

const { URL } = require('node:url');
const fs = require('node:fs');
const path = require('node:path');
const { installClientSecurityHeaders, verifyBlockedScriptInjection } = require('./lib/client-security-headers');
const { ethers } = require('ethers');
const demoSessions = require('../client/src/variables/demo/demo_sessions.json');
const knownSessions = require('../known-sessions.json');
const registryAbi = require('../client/src/contractsABI/SESSION_REGISTRY_ABI.json');
const contracts = require('../client/src/variables/contracts.json');
const publicSocialPreview = require('../client/src/variables/publicSocialPreview.json');
const registryInterface = new ethers.utils.Interface(registryAbi);

const DEFAULT_BASE_URL = 'http://127.0.0.1:3000';
const DEFAULT_ROUTES = Object.freeze([
  '/new',
  '/session/demo',
  '/session/demo/questions',
  '/session/pe4',
  '/admin',
  '/about',
  '/docs',
  '/contracts',
  '/benchmarks',
  '/debate',
  '/beta',
  '/contributors',
  '/matrix',
  '/demos',
]);
const DEFAULT_ROUTE_TEXT = Object.freeze({
  '/session/new': ['New session'],
  '/session/demo': ['Demo Session', 'Groups', 'Results'],
  '/session/demo/questions': ['Questions', 'Results', 'Existential risk from AI justifies extraordinary precautions.'],
  '/session/pe4': ['Groups', 'Results'],
  '/admin': ['Session Admin'],
  '/about': ['Context Engine'],
  '/docs': ['Docs'],
  '/contracts': ['Docs'],
  '/debate': ['Page not found', 'Path: /debate'],
  '/beta': ['Page not found', 'Path: /beta'],
  '/contributors': ['Page not found', 'Path: /contributors'],
  '/matrix': ['Page not found', 'Path: /matrix'],
  '/demos': ['Page not found', 'Path: /demos'],
});
const DEFAULT_LAYOUT_PROBE_SELECTORS = Object.freeze([
  '[data-testid="ce-survey-submit"]',
  '[data-testid="ce-create-submit"]',
  '[data-testid="ce-doc-upload-file-button"]',
  '[data-testid="ce-doc-url-add-button"]',
  '[data-testid="ce-doc-lock-toggle"]',
  '[data-testid="ce-session-listening-start"]',
  '[data-testid="ce-session-listening-stop"]',
]);

const DEMO_READY_WORKER_SESSION_SLUG = 'demo';
const DEMO_READY_WORKER_SOURCE_SLUG = 'demo-sh';
const DEMO_READY_WORKER_CONFIG = demoSessions[DEMO_READY_WORKER_SOURCE_SLUG] || {};
const DEMO_READY_WORKER_ORIGIN = normalizeBaseUrl(DEMO_READY_WORKER_CONFIG.corsWorkerUrl || '');
const DEMO_STORAGE_LIST_FIXTURE_RESOURCES = new Set(['questions', 'responses', 'surveys']);
const LOCAL_WORKER_CAPABILITIES = { type: 'ce_worker_capabilities', version: 1, apiVersion: 1, bundle: null, features: [] };
const LOCAL_SMOKE_IMAGE_URLS = new Set([
  'https://www.cosmos-institute.org/media/logo.svg',
  'https://cosmosaccessmemory.b-cdn.net/1777891088662-oaript.png',
  'https://ethereum.org/images/assets/eth-diamond-glyph.png',
  'https://images.squarespace-cdn.com/content/v1/631d02b2dfa9482a32db47ec/250a39fb-f2d0-432e-8784-4d2113ba8ae6/favicon.ico?format=100w',
  'https://cdn.prod.website-files.com/65b2cb5abdecf7cd7747e170/65d5ef08c6a2bf96d1f60a27_favicon.png',
]);

function isLocalSmokeBaseUrl(rawBaseUrl = '') {
  try {
    const hostname = new URL(rawBaseUrl).hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '::1' || /^127(?:\.\d{1,3}){3}$/.test(hostname);
  } catch (_error) {
    return false;
  }
}

function isDemoStorageListFixtureRequest(requestUrl = '') {
  try {
    const url = new URL(requestUrl);
    return (
      url.origin === DEMO_READY_WORKER_ORIGIN &&
      url.pathname === '/storage/list' &&
      (DEMO_STORAGE_LIST_FIXTURE_RESOURCES.has(url.searchParams.get('resource') || '') ||
        (url.searchParams.get('resource') === 'docsContext' && url.searchParams.get('role') === 'context'))
    );
  } catch (_error) {
    return false;
  }
}

function isSessionSetupRoute(route) {
  const pathname = String(route || '').split(/[?#]/, 1)[0];
  return pathname === '/new' || pathname === '/session/new';
}

function shouldInstallDemoWorkerFixture(baseUrl, route) {
  const pathname = String(route || '').split(/[?#]/, 1)[0];
  return isLocalSmokeBaseUrl(baseUrl) &&
    (isSessionSetupRoute(route) || pathname.startsWith('/session/demo') ||
      ['/debate', '/beta', '/contributors', '/matrix', '/demos', '/atlas'].includes(pathname) ||
      pathname.startsWith('/atlas/') || pathname.startsWith('/su/'));
}

async function installLocalSmokeFixtureRoutes(page, baseUrl, route = '') {
  if (!isLocalSmokeBaseUrl(baseUrl)) return;
  const appOrigin = new URL(baseUrl).origin;
  // A session in known-sessions.json opens from its normal link; its Worker reads come from fixtures.
  const pinnedSlug = (String(route).split(/[?#]/, 1)[0].match(/^\/session\/([^/]+)$/) || [])[1] || '';
  const pinned = Object.hasOwn(knownSessions, pinnedSlug) ? knownSessions[pinnedSlug] : null;
  await page.addInitScript(() => {
    let serviceWorker;
    // Sandboxed report frames throw when this property is read.
    try { serviceWorker = navigator.serviceWorker; } catch (_) { return; }
    if (serviceWorker) serviceWorker.register = async () => {
      throw new Error('Service worker registration is disabled in local navigation smoke');
    };
  });
  // Keep local CI independent of live RPCs and remote presentation assets.
  // Later, specific Worker fixtures run first; unmatched requests still fail.
  await page.route('**/*', async (requestRoute) => {
    const request = requestRoute.request();
    const url = new URL(request.url());
    if (url.origin === appOrigin) return requestRoute.continue();
    if (pinned && request.method() === 'GET' && url.origin === pinned.worker) {
      if (url.pathname === '/session-config' && url.searchParams.get('slug') === pinnedSlug) {
        return requestRoute.fulfill({ json: {
          ok: true, sessionSlug: pinnedSlug,
          config: {
            slug: pinnedSlug, sessionId: pinned.sessionId, sessionName: pinned.name, corsWorkerUrl: `${pinned.worker}/`,
            configRevision: 'local-navigation-smoke', sessionModeProfile: DEMO_READY_WORKER_CONFIG.sessionModeProfile,
          },
        } });
      }
      if (url.pathname === '/storage/list' && DEMO_STORAGE_LIST_FIXTURE_RESOURCES.has(url.searchParams.get('resource'))) {
        return requestRoute.fulfill({ json: { items: [], listComplete: true } });
      }
      if (url.pathname === '/resource-presence' && !url.search) {
        return requestRoute.fulfill({ json: { ok: true, interview: { ready: false } } });
      }
    }
    if (request.method() === 'GET' && request.url() === 'https://demo-worker-030226.agalmic.workers.dev/capabilities?slug=') {
      return requestRoute.fulfill({ json: LOCAL_WORKER_CAPABILITIES });
    }
    if (request.method() === 'GET' && LOCAL_SMOKE_IMAGE_URLS.has(request.url())) {
      return requestRoute.fulfill({ contentType: 'image/png', path: path.join(__dirname, '../client/public/favicon-32x32.png') });
    }
    if (request.method() === 'POST' && url.pathname === '/' && ['https://sepolia.optimism.io', 'https://op-sepolia-testnet.api.pocket.network'].includes(url.origin)) {
      let payload;
      try { payload = request.postDataJSON(); } catch (_) { return requestRoute.abort('blockedbyclient'); }
      const results = { eth_blockNumber: '0x1', eth_chainId: '0xaa37dc' };
      const registryAddress = contracts.sessionRegistryAddresses['11155420'].toLowerCase();
      const logAddresses = [registryAddress, ...Object.values(contracts.sessionContractsByChain['11155420']).map((address) => address.toLowerCase())];
      if (payload?.method === 'eth_getLogs' && logAddresses.includes(payload.params?.[0]?.address?.toLowerCase())) results.eth_getLogs = [];
      if (payload?.method === 'eth_getBlockByNumber' && ['0x1', 'latest'].includes(payload.params?.[0])) {
        results.eth_getBlockByNumber = {
          number: '0x1', hash: `0x${'01'.repeat(32)}`, parentHash: ethers.constants.HashZero,
          timestamp: '0x1', nonce: '0x0000000000000000', difficulty: '0x0', gasLimit: '0x0', gasUsed: '0x0',
          miner: ethers.constants.AddressZero, extraData: '0x', transactions: [],
        };
      }
      if (Object.hasOwn(results, payload?.method)) {
        return requestRoute.fulfill({ json: { jsonrpc: '2.0', id: payload.id, result: results[payload.method] } });
      }
      if (payload?.method === 'eth_call' && payload.params?.[0]?.to?.toLowerCase() === registryAddress) {
        try {
          const call = registryInterface.parseTransaction({ data: payload.params[0].data });
          let values;
          if (call.name === 'getSessionCount') values = [0];
          if (call.name === 'getSessionBySlug' && call.args[0] === 'pe4') {
            const metadata = `data:application/json,${encodeURIComponent(JSON.stringify({ blockLimits: { start: 1 } }))}`;
            values = ['pe4', 11155420, metadata, '', ethers.constants.AddressZero, 1, 1, `0x${'12'.repeat(16)}`];
          }
          if (call.args[0] === 'pe4') {
            if (call.name === 'getResourceGate') values = [[], 11155420, 0, 0];
            if (call.name === 'getSessionFields') values = [call.args[1].map(() => '')];
            if (call.name === 'getSessionField') values = [''];
          }
          if (values) return requestRoute.fulfill({ json: { jsonrpc: '2.0', id: payload.id, result: registryInterface.encodeFunctionResult(call.name, values) } });
        } catch (_) { /* Unrecognized RPC reads fail below. */ }
      }
    }
    return requestRoute.abort('blockedbyclient');
  });
}

function isDemoReadyInterviewRoute(route = '') {
  try {
    const url = new URL(route, 'http://context-engine.local');
    return (
      url.pathname === `/${DEMO_READY_WORKER_SESSION_SLUG === 'demo' ? 'session/demo' : `session/${DEMO_READY_WORKER_SESSION_SLUG}`}` &&
      url.searchParams.get('mode') === 'interview' &&
      normalizeBaseUrl(url.searchParams.get('worker') || '') === DEMO_READY_WORKER_ORIGIN
    );
  } catch (_error) {
    return false;
  }
}

function buildDemoReadyInterviewConfig() {
  return {
    ...DEMO_READY_WORKER_CONFIG,
    slug: DEMO_READY_WORKER_SESSION_SLUG,
    sessionName: 'Demo Session',
    corsWorkerUrl: `${DEMO_READY_WORKER_ORIGIN}/`,
  };
}

async function installDemoWorkerFixtureRoutes(page, baseUrl, route) {
  if (!shouldInstallDemoWorkerFixture(baseUrl, route) || !DEMO_READY_WORKER_ORIGIN) return;

  // Setup, unknown-page checks, and shared demo views also warm the default demo cache.
  // Isolate its pinned read endpoint so local navigation checks stay independent of live data.
  // Non-local base URLs still exercise the real Worker/CORS path.
  await page.route(`${DEMO_READY_WORKER_ORIGIN}/storage/list?*`, (requestRoute) => {
    if (requestRoute.request().method() !== 'GET' || !isDemoStorageListFixtureRequest(requestRoute.request().url())) {
      return requestRoute.fallback();
    }
    return requestRoute.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [], listComplete: true }),
    });
  });

  if (String(route || '').startsWith('/session/demo')) {
    await page.route(
      (url) => url.origin === DEMO_READY_WORKER_ORIGIN && url.pathname === '/capabilities' &&
        url.searchParams.get('slug') === DEMO_READY_WORKER_SESSION_SLUG,
      (requestRoute) => requestRoute.request().method() === 'GET'
        ? requestRoute.fulfill({ json: LOCAL_WORKER_CAPABILITIES })
        : requestRoute.fallback(),
    );
    // Presence reads omit the query when the Worker already owns the session.
    // Match the exact path in both forms without touching writes or other Workers.
    await page.route(
      (url) => url.origin === DEMO_READY_WORKER_ORIGIN && url.pathname === '/resource-presence',
      (requestRoute) => {
        if (requestRoute.request().method() !== 'GET') return requestRoute.fallback();
        return requestRoute.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, interview: { ready: isDemoReadyInterviewRoute(route) } }),
        });
      },
    );
  }

  if (!isDemoReadyInterviewRoute(route)) return;

  const config = buildDemoReadyInterviewConfig();
  await page.route(`${DEMO_READY_WORKER_ORIGIN}/session-config?*`, (requestRoute) =>
    requestRoute.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        sessionSlug: DEMO_READY_WORKER_SESSION_SLUG,
        config,
        configRevision: String(config.configRevision || 'demo-sh-v1'),
      }),
    }),
  );
  await page.route(`${DEMO_READY_WORKER_ORIGIN}/interview/starter?*`, (requestRoute) =>
    requestRoute.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ openingPrompt: '' }),
    }),
  );
}

function normalizeBaseUrl(rawBaseUrl = DEFAULT_BASE_URL) {
  const url = new URL(rawBaseUrl);
  url.pathname = '/';
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/$/, '');
}

function normalizeRoutes(rawRoutes = process.env.SMOKE_ROUTES) {
  const routes = rawRoutes
    ? rawRoutes.split(',').map((route) => route.trim()).filter(Boolean)
    : DEFAULT_ROUTES;

  return routes.map((route) => (route.startsWith('/') ? route : `/${route}`));
}

function resolveViewport(rawViewport = process.env.PLAYWRIGHT_VIEWPORT) {
  if (rawViewport === 'mobile') {
    return { width: 390, height: 844 };
  }

  return { width: 1440, height: 1000 };
}

function normalizeLayoutProbeSelectors(rawSelectors = process.env.SMOKE_LAYOUT_PROBE_SELECTORS) {
  if (Array.isArray(rawSelectors)) {
    return rawSelectors.map((selector) => String(selector || '').trim()).filter(Boolean);
  }
  const raw = String(rawSelectors || '').trim();
  if (!raw) return [...DEFAULT_LAYOUT_PROBE_SELECTORS];
  return raw.split(',').map((selector) => selector.trim()).filter(Boolean);
}

function isAllowedFailedRequest(requestUrl, baseUrl) {
  let parsed;
  try {
    parsed = new URL(requestUrl);
  } catch (_error) {
    return false;
  }

  const base = new URL(baseUrl);
  if (parsed.origin === base.origin) {
    return false;
  }

  return (
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
    parsed.port === '8545'
  );
}

function isExpectedLoadedMediaAbort(request = {}, loadedMediaUrls = []) {
  return (
    request.resourceType === 'media' &&
    request.failure === 'net::ERR_ABORTED' &&
    Array.isArray(loadedMediaUrls) &&
    loadedMediaUrls.includes(request.url)
  );
}

function isAllowedConsoleIssue(issue) {
  if (issue.type === 'warning') {
    return true;
  }

  return (
    issue.text.startsWith('Warning: ') ||
    issue.text.startsWith('Failed to load resource:') ||
    /^Access to fetch at 'http:\/\/(?:127\.0\.0\.1|localhost):8545\/' .* has been blocked by CORS policy:/.test(
      issue.text,
    )
  );
}

function routeUrl(baseUrl, route) {
  return `${baseUrl}${route}`;
}

function findMissingExpectedText(bodyText, expectedText = []) {
  const normalizedBodyText = String(bodyText || '').toLowerCase();
  return expectedText
    .filter((text) => !normalizedBodyText.includes(String(text).toLowerCase()));
}

async function runRouteProbe(page, probe, context = {}) {
  if (typeof probe !== 'function') return [];
  try {
    const failures = await probe(page, context);
    if (!Array.isArray(failures)) return [];
    return failures.map((failure) => String(failure || '').trim()).filter(Boolean);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error || 'route probe failed')];
  }
}

async function dismissOnboardingIfPresent(page, { timeoutMs }) {
  const overlay = page.getByTestId('ce-onboarding-overlay');
  if ((await overlay.count()) === 0) return;

  await overlay.getByRole('button', { name: /^Skip$/i }).click();
  await overlay.waitFor({ state: 'detached', timeout: timeoutMs });
}

const SESSION_SETUP_SECTIONS = Object.freeze([
  'basics',
  'context',
  'questions',
  'groups',
  'participation',
  'results',
  'access',
  'hosting',
  'ai',
]);

// The one-page setup renders every section and Create, and a caret opens a section.
async function probeSessionSetup(page, { timeoutMs } = {}) {
  await dismissOnboardingIfPresent(page, { timeoutMs });
  const failures = [];
  for (const key of SESSION_SETUP_SECTIONS) {
    try {
      await page.getByTestId(`ce-setup-section-${key}`).waitFor({ state: 'visible', timeout: timeoutMs });
    } catch (_error) {
      failures.push(`setup section ${key} did not render`);
    }
  }
  try {
    await page.getByTestId('ce-wizard-publish').waitFor({ state: 'visible', timeout: timeoutMs });
  } catch (_error) {
    failures.push('the Create button did not render');
  }
  if (failures.length) return failures;
  const more = page.getByTestId('ce-setup-more-hosting');
  await more.click();
  if ((await more.getAttribute('aria-expanded')) !== 'true') failures.push('the hosting caret did not open its section');
  return failures;
}

async function probeBenchmarkReportFrame(page, { timeoutMs } = {}) {
  try {
    const frame = page.getByTestId('ce-benchmark-report-frame').contentFrame();
    await frame.getByText('AI Opinions Benchmark', { exact: false }).waitFor({ timeout: timeoutMs });
    await frame.locator('[data-ce-report-view-mode="wording"]').click({ timeout: timeoutMs });
    await frame.getByRole('combobox', { name: 'Model', exact: true }).waitFor({ state: 'visible', timeout: timeoutMs });
    return [];
  } catch (error) {
    return [`benchmark report did not open the Wording controls: ${error?.message || error}`];
  }
}

async function probeDefaultPublicPreview(page, { timeoutMs, baseUrl, route } = {}) {
  const { image, video, twitterCard } = publicSocialPreview;
  const expected = {
    'meta[property="og:type"]': 'video.other',
    'meta[property="og:video"]': video.url,
    'meta[property="og:video:secure_url"]': video.url,
    'meta[property="og:video:type"]': video.type,
    'meta[property="og:video:width"]': String(video.width),
    'meta[property="og:video:height"]': String(video.height),
    'meta[property="og:image"]': image.url,
    'meta[property="og:image:type"]': image.type,
    'meta[property="og:image:width"]': String(image.width),
    'meta[property="og:image:height"]': String(image.height),
    'meta[property="og:image:alt"]': image.alt,
    'meta[name="twitter:card"]': twitterCard,
    'meta[name="twitter:image"]': image.url,
    'meta[name="twitter:image:alt"]': image.alt,
    'meta[property="og:url"]': routeUrl(baseUrl, route),
  };
  await page.waitForFunction((tags) => Object.entries(tags).every(([selector, content]) => {
    const nodes = document.head.querySelectorAll(selector);
    return nodes.length === 1 && nodes[0].getAttribute('content') === content;
  }), expected, { timeout: timeoutMs });
  const badges = page.getByTestId('ce-about-practice-summary');
  await badges.waitFor({ state: 'attached', timeout: timeoutMs });
  const badge = badges.locator('img[src*="agent-village-badge"]');
  await badge.scrollIntoViewIfNeeded({ timeout: timeoutMs });
  const width = await badge.evaluate(async image => {
    await image.decode();
    return image.naturalWidth;
  });
  if (width > 160 || await badges.locator('img[src*="agent-village-wrapped/attachments/header.jpg"]').count()) {
    throw new Error('Recognition must use the small Agent Village thumbnail');
  }
  return [];
}

const DEFAULT_ROUTE_PROBES = Object.freeze({
  '/new': probeSessionSetup,
  '/session/new': probeSessionSetup,
  '/benchmarks': probeBenchmarkReportFrame,
  '/about': probeDefaultPublicPreview,
});

async function inspectRoute(browser, baseUrl, route, options = {}) {
  const page = await browser.newPage({
    viewport: options.viewport || resolveViewport(),
  });
  const consoleIssues = [];
  const pageErrors = [];
  const failedRequests = [];
  const badResponses = [];

  await installLocalSmokeFixtureRoutes(page, baseUrl, route);

  await installDemoWorkerFixtureRoutes(page, baseUrl, route);
  const securityPolicyViolations = isLocalSmokeBaseUrl(baseUrl)
    ? await installClientSecurityHeaders(page, baseUrl) : [];

  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') {
      consoleIssues.push({
        type: msg.type(),
        text: msg.text(),
      });
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });
  page.on('requestfailed', (request) => {
    failedRequests.push({
      url: request.url(),
      failure: request.failure()?.errorText || 'unknown request failure',
      resourceType: request.resourceType(),
    });
  });
  page.on('response', (response) => {
    const status = response.status();
    const url = response.url();
    if (status >= 400 && new URL(url).origin === new URL(baseUrl).origin) {
      badResponses.push({
        url,
        status,
        resourceType: response.request().resourceType(),
      });
    }
  });

  const response = await page.goto(routeUrl(baseUrl, route), {
    waitUntil: 'domcontentloaded',
    timeout: options.timeoutMs || 30000,
  });
  await page.waitForSelector('#root', { state: 'attached', timeout: options.timeoutMs || 15000 });
  const expectedText = options.expectedText?.[route] || DEFAULT_ROUTE_TEXT[route] || [];
  if (options.settleMs || !expectedText.length) await page.waitForTimeout(options.settleMs || 2500);
  if (expectedText.length) {
    // A mounted app shell can still be waiting for the session and its questions.
    try {
      await page.waitForFunction((labels) => {
        const text = (document.body?.innerText || '').replace(/\s+/g, ' ').toLowerCase();
        return labels.every((label) => text.includes(String(label).toLowerCase()));
      }, expectedText, { timeout: options.timeoutMs || 15000 });
    } catch (error) {
      if (error.name !== 'TimeoutError') throw error;
      // Take the final snapshot below so the report names each missing label.
    }
  }
  const routeProbeFailures = await runRouteProbe(page, options.routeProbe, {
    baseUrl,
    route,
    timeoutMs: options.timeoutMs || 15000,
  });

  const layoutProbeSelectors = options.layoutProbeSelectors || normalizeLayoutProbeSelectors();
  const info = await page.evaluate((selectors) => {
    const root = document.querySelector('#root');
    const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
    const styleTags = document.querySelectorAll('style').length;
    const linkedStyles = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      .map((link) => link.href);
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    const loadedMediaUrls = Array.from(new Set(
      Array.from(document.querySelectorAll('video, audio'))
        .filter((media) => media.readyState >= 1 && !media.error)
        .map((media) => media.currentSrc)
        .filter(Boolean)
    ));
    const isInViewport = (rect) => (
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < viewportHeight &&
      rect.left < viewportWidth
    );
    const labelFor = (element, selector) => (
      element.getAttribute('data-testid') ||
      element.getAttribute('aria-label') ||
      element.textContent?.replace(/\s+/g, ' ').trim().slice(0, 80) ||
      selector
    );
    const layoutIssues = [];

    (Array.isArray(selectors) ? selectors : []).forEach((selector) => {
      let elements = [];
      try {
        elements = Array.from(document.querySelectorAll(selector));
      } catch (_error) {
        layoutIssues.push(`${selector}: invalid layout probe selector`);
        return;
      }
      elements.forEach((element) => {
        const style = window.getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) === 0) return;
        const rect = element.getBoundingClientRect();
        if (!isInViewport(rect)) return;

        const label = labelFor(element, selector);
        if (rect.width < 1 || rect.height < 1) {
          layoutIssues.push(`${label}: visible control has a zero-sized box`);
          return;
        }
        const text = element.textContent?.replace(/\s+/g, ' ').trim() || '';
        const clipsInlineText = (
          text &&
          (style.overflowX === 'hidden' || style.textOverflow === 'ellipsis') &&
          element.scrollWidth > Math.ceil(rect.width) + 2
        );
        const clipsBlockText = (
          text &&
          style.overflowY === 'hidden' &&
          element.scrollHeight > Math.ceil(rect.height) + 2
        );
        if (clipsInlineText || clipsBlockText) {
          layoutIssues.push(`${label}: visible text appears clipped`);
        }
      });
    });

    return {
      title: document.title,
      rootChildren: root ? root.children.length : 0,
      agentNoteLeft: !!document.getElementById('ce-agent-note'),
      bodyText,
      bodyTextLength: bodyText.length,
      bodyTextPreview: bodyText.slice(0, 240),
      styleCount: styleTags + linkedStyles.length,
      layoutIssues,
      loadedMediaUrls,
    };
  }, layoutProbeSelectors);

  await page.close();

  const { bodyText, loadedMediaUrls: rawLoadedMediaUrls, ...reportInfo } = info;
  const loadedMediaUrls = Array.isArray(rawLoadedMediaUrls) ? rawLoadedMediaUrls : [];
  const reportableFailedRequests = failedRequests
    .filter((request) => !isExpectedLoadedMediaAbort(request, loadedMediaUrls));
  const unexpectedFailedRequests = reportableFailedRequests
    .filter((request) => !isAllowedFailedRequest(request.url, baseUrl));
  const unexpectedConsoleIssues = consoleIssues
    .filter((issue) => !isAllowedConsoleIssue(issue));
  const missingText = findMissingExpectedText(bodyText, expectedText);

  return {
    route,
    status: response?.status() || null,
    ...reportInfo,
    badResponses,
    failedRequests: reportableFailedRequests,
    unexpectedFailedRequests,
    consoleIssues,
    unexpectedConsoleIssues,
    pageErrors,
    securityPolicyViolations,
    missingText,
    routeProbeFailures,
  };
}

// Files the site serves exactly as they are in the repo, not the app shell.
const STATIC_FILES = Object.freeze({
  '/known-sessions.json': path.join(__dirname, '../known-sessions.json'),
  '/skill.md': path.join(__dirname, '../client/public/agent-guide.md'),
});

async function checkStaticFiles(baseUrl, fetchFile = fetch) {
  const failures = [];
  for (const [route, file] of Object.entries(STATIC_FILES)) {
    const response = await fetchFile(`${baseUrl}${route}`);
    const body = response.ok ? await response.text() : '';
    if (body !== fs.readFileSync(file, 'utf8')) {
      failures.push(`${route}: not served as ${path.relative(path.join(__dirname, '..'), file)} (status ${response.status})`);
    }
  }
  return failures;
}

function summarizeFailures(results) {
  const failures = [];

  results.forEach((result) => {
    if (result.status !== 200) {
      failures.push(`${result.route}: document status ${result.status}`);
    }
    if (result.rootChildren < 1) {
      failures.push(`${result.route}: #root rendered no children`);
    }
    // The started app removes index.html's note for agents that fetch without running it.
    if (result.agentNoteLeft) {
      failures.push(`${result.route}: the note for AI agents is still on the page`);
    }
    if (result.bodyTextLength < 1) {
      failures.push(`${result.route}: no visible body text`);
    }
    if (result.styleCount < 1) {
      failures.push(`${result.route}: no stylesheet/style tags detected`);
    }
    result.missingText.forEach((text) => {
      failures.push(`${result.route}: missing expected text "${text}"`);
    });
    result.badResponses.forEach((response) => {
      failures.push(`${result.route}: ${response.status} ${response.url}`);
    });
    result.unexpectedFailedRequests.forEach((request) => {
      failures.push(`${result.route}: failed ${request.resourceType} ${request.url} (${request.failure})`);
    });
    result.unexpectedConsoleIssues.forEach((issue) => {
      failures.push(`${result.route}: console ${issue.type}: ${issue.text}`);
    });
    result.pageErrors.forEach((error) => {
      failures.push(`${result.route}: page error: ${error}`);
    });
    (result.securityPolicyViolations || []).forEach((event) => {
      failures.push(`${result.route}: CSP ${event.disposition} ${event.effectiveDirective}: ${event.blockedURI} in ${event.documentURI}`);
    });
    (result.routeProbeFailures || []).forEach((failure) => {
      failures.push(`${result.route}: route probe: ${failure}`);
    });
    (result.layoutIssues || []).forEach((issue) => {
      failures.push(`${result.route}: layout issue: ${issue}`);
    });
  });

  return failures;
}

function compactSmokeSummary(summary) {
  return {
    baseUrl: summary.baseUrl,
    browserName: summary.browserName,
    viewport: summary.viewport,
    routes: summary.results.map((result) => ({
      route: result.route,
      status: result.status,
      rootChildren: result.rootChildren,
      bodyTextLength: result.bodyTextLength,
      bodyTextPreview: result.bodyTextPreview,
      styleCount: result.styleCount,
      allowedLocalChainFailures: result.failedRequests.length - result.unexpectedFailedRequests.length,
      unexpectedFailedRequests: result.unexpectedFailedRequests.length,
      unexpectedConsoleIssues: result.unexpectedConsoleIssues.length,
      pageErrors: result.pageErrors.length,
      securityPolicyViolations: (result.securityPolicyViolations || []).length,
      routeProbeFailures: (result.routeProbeFailures || []).length,
      layoutIssues: (result.layoutIssues || []).length,
      missingText: result.missingText,
    })),
    failures: summary.failures,
    scriptInjection: summary.scriptInjection,
  };
}

async function runSmoke(options = {}) {
  const baseUrl = normalizeBaseUrl(options.baseUrl || process.env.BASE_URL || DEFAULT_BASE_URL);
  const routes = options.routes || normalizeRoutes();
  const browserName = options.browserName || process.env.PLAYWRIGHT_BROWSER || 'chromium';
  const viewport = options.viewport || resolveViewport();
  const { [browserName]: browserType } = require('playwright');

  if (!browserType) {
    throw new Error(`Unsupported PLAYWRIGHT_BROWSER "${browserName}"`);
  }

  const browser = await browserType.launch({
    headless: true,
    ...(browserName === 'chromium' && isLocalSmokeBaseUrl(baseUrl)
      ? { args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${new URL(baseUrl).hostname}`] }
      : {}),
  });
  try {
    const results = [];
    for (const route of routes) {
      results.push(await inspectRoute(browser, baseUrl, route, {
        expectedText: options.expectedText,
        settleMs: options.settleMs,
        timeoutMs: options.timeoutMs,
        viewport,
        layoutProbeSelectors: options.layoutProbeSelectors,
        routeProbe: options.routeProbes?.[route] || DEFAULT_ROUTE_PROBES[route],
      }));
    }

    return {
      baseUrl,
      browserName,
      viewport,
      results,
      failures: [...summarizeFailures(results), ...(isLocalSmokeBaseUrl(baseUrl) ? await checkStaticFiles(baseUrl) : [])],
      scriptInjection: isLocalSmokeBaseUrl(baseUrl) ? await verifyBlockedScriptInjection(browser, baseUrl) : null,
    };
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  runSmoke()
    .then((summary) => {
      const output = (process.env.SMOKE_VERBOSE === '1' || summary.failures.length)
        ? summary
        : compactSmokeSummary(summary);
      console.log(JSON.stringify(output, null, 2));
      if (summary.failures.length) {
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}

module.exports = {
  STATIC_FILES,
  checkStaticFiles,
  DEFAULT_BASE_URL,
  DEFAULT_LAYOUT_PROBE_SELECTORS,
  DEFAULT_ROUTE_PROBES,
  DEFAULT_ROUTES,
  DEFAULT_ROUTE_TEXT,
  compactSmokeSummary,
  dismissOnboardingIfPresent,
  findMissingExpectedText,
  inspectRoute,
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
  runSmoke,
  summarizeFailures,
};

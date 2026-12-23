import assert from 'node:assert/strict';
import { installClientSecurityHeaders } from './lib/client-security-headers.js';
import { assertReadable } from './civic-theme-overlay-smoke.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { ethers } from 'ethers';
import { createWorkerRuntime } from '../workers/sessionCorsWorker/worker.js';
import { SessionWriteCoordinator } from '../workers/sessionCorsWorker/sessionWriteCoordinator.js';
import { installSessionCoordinatorBinding } from '../tests/helpers/sessionCorsWorkerTestUtils.mjs';
import { createWorkerClient } from '../mcp/lib/workerClient.mjs';
import { buildQuestionRecord } from '../mcp/lib/records.mjs';
import { buildPasskeyDerivedWallet, toPasskeyEoaSeedRecord } from './lib/passkey-derived-wallet.js';
import { DEFAULT_AI_MODELS } from '../shared/aiDefaults.mjs';

const baseUrl = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
assert(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseUrl).hostname), 'This smoke requires a local client');
const workerOrigin = 'https://setup-smoke.example.test';
const agentInstructions = 'Join the Reviewers group.';
// The session's Logo, a link this run serves itself: a 1x1 PNG.
const logoUrl = 'https://logo.example.test/setup-smoke-logo.png';
const logoPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const outputDir = process.env.OUTPUT_DIR || 'artifacts/session-setup-smoke';
const startedAt = performance.now();
await mkdir(outputDir, { recursive: true });
const passkeyFixture = (name) => {
  const credentialId = Buffer.from(`setup-smoke-${name}`).toString('base64url');
  const { wallet } = buildPasskeyDerivedWallet(credentialId);
  return { wallet, seed: toPasskeyEoaSeedRecord({ credentialId, address: wallet.address }) };
};
const adminFixture = passkeyFixture('admin');
const admin = adminFixture.wallet;
const kv = () => {
  const values = new Map();
  const metadata = new Map();
  return {
    values,
    // Cloudflare's bulk get: up to 100 keys as one operation, answered as a Map.
    get: async (key) =>
      Array.isArray(key) ? new Map(key.map((name) => [name, values.get(name) ?? null])) : (values.get(key) ?? null),
    put: async (key, value, options) => {
      values.set(key, value);
      if (options?.metadata) metadata.set(key, options.metadata);
      else metadata.delete(key);
    },
    delete: async (key) => {
      metadata.delete(key);
      return values.delete(key);
    },
    // Like Cloudflare, a listed key carries the metadata it was stored with.
    list: async ({ prefix = '' } = {}) => ({
      keys: [...values.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((name) => ({ name, ...(metadata.has(name) ? { metadata: metadata.get(name) } : {}) })),
      list_complete: true,
    }),
  };
};
// This run takes the dashboard path, so bind only the KV namespace its template declares.
const env = installSessionCoordinatorBinding({
  GROUP_KV: kv(),
  CE_STORAGE_IN_GROUP_KV: '1',
  BOOTSTRAP_ADMIN_ADDRESS: admin.address,
  LOGIN_TRUSTED_ORIGINS: baseUrl,
  ADMIN_TRUSTED_ORIGINS: baseUrl,
  TOKEN_HMAC_SECRET: 'synthetic-session-setup-token-key',
  AGENT_MANAGED_ROOT_SECRET: 'synthetic-fresh-session-agent-root-secret',
  CE_STORAGE_ENVELOPE_KEK: 'synthetic-session-setup-envelope-key',
});
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error('Session setup smoke must not call an external service');
};
const aiProviderCalls = [];
let failSponsoredAnalysis = false;
const worker = createWorkerRuntime(env, {
  fetch: async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(init.headers.authorization, 'Bearer synthetic-ai-key-not-a-credential');
    const body = JSON.parse(init.body);
    // Group analysis tries the new session's thinking model, then its fast model.
    assert.ok([DEFAULT_AI_MODELS.thinking, DEFAULT_AI_MODELS.fast].includes(body.model), body.model);
    aiProviderCalls.push({ model: body.model, failed: failSponsoredAnalysis });
    if (failSponsoredAnalysis) return Response.json({ error: { message: 'Synthetic sponsored analysis outage' } }, { status: 503 });
    return Response.json({ output_text: JSON.stringify({
      name: 'Shared infrastructure', short: 'Support shared tools',
      long: 'The sponsored model described this group from its recorded votes.',
    }) });
  },
  rpcFetch: async () => assert.fail('Session setup smoke must not call an external RPC'),
});
const browser = await chromium.launch({
  headless: true,
  args: [`--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${new URL(baseUrl).hostname}`],
});
const calls = [];
const securityPolicyRuns = [];
const walletWorkerUrls = new Set();
const fixtureContext = async ({ seed }, { workerEnv = env, failResponseUploadAt = 0, loseResponseUploadAt = 0, deferLostResponseListingUntilReplay = false, unavailableSubmit = false, responseUploads = [] } = {}) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  context.setDefaultTimeout(30000);
  await context.addInitScript(
    ({ seed, appOrigin }) => {
      if (location.origin !== appOrigin) return;
      localStorage.setItem('ce_onboarding_complete', 'true');
      const bytes = (value) => {
        const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
        return Uint8Array.from(atob(base64 + '='.repeat((4 - base64.length % 4) % 4)), (char) => char.charCodeAt(0));
      };
      const credential = {
        rawId: bytes(seed.credentialId).buffer,
        getClientExtensionResults: () => ({ prf: { enabled: true, results: { first: bytes(seed.prfOutput).buffer } } }),
      };
      Object.defineProperty(navigator, 'credentials', {
        configurable: true,
        value: { create: async () => credential, get: async () => credential },
      });
    },
    { seed, appOrigin: new URL(baseUrl).origin },
  );
  // Playwright answers CORS preflights itself for fulfilled routes. The header
  // assertion below checks actual replies; direct Worker tests cover OPTIONS.
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === new URL(baseUrl).origin) return route.continue();
    if (url.href === logoUrl) return route.fulfill({ status: 200, contentType: 'image/png', body: logoPng });
    if (url.origin !== workerOrigin) return route.abort();
    if (url.pathname === '/ai') {
      const payload = request.postDataJSON();
      assert.equal(payload.provider, 'openai');
      assert.ok([DEFAULT_AI_MODELS.thinking, DEFAULT_AI_MODELS.fast].includes(payload.model), payload.model);
      assert.equal(Object.hasOwn(payload, 'apiKey'), false, 'Polis uses the sponsored Worker key');
    }
    const upload = url.pathname === '/storage/upload' && request.method() === 'POST'
      ? request.postDataJSON()
      : null;
    const responseUpload = upload?.resource === 'responses'
      ? { questionId: (typeof upload.data === 'string' ? JSON.parse(upload.data) : upload.data).questionID }
      : null;
    if (responseUpload) responseUploads.push(responseUpload);
    // Number each upload as it arrives: a Submit sends a few at once, so by the time the
    // Worker answers, later uploads may already have arrived.
    const uploadNumber = responseUpload ? responseUploads.length : 0;
    const failUpload = responseUpload && uploadNumber === failResponseUploadAt;
    let response = failUpload ? new Response(JSON.stringify({ error: 'Synthetic storage outage (503)' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': baseUrl },
    }) : await worker.fetch(
      new Request(request.url(), {
        method: request.method(),
        headers: request.headers(),
        body: request.postDataBuffer() || undefined,
      }),
      workerEnv,
      { waitUntil: () => {} },
    );
    if (!failUpload && request.headers().origin) {
      assert.equal(response.headers.get('access-control-allow-origin'), request.headers().origin,
        `Worker CORS header missing for ${request.method()} ${url.pathname}`);
    }
    // Receipt replay must also work while KV listings lag the committed upload.
    // Keep this one fixture stale until replay; reload fixtures use fresh lists.
    const deferredId = deferLostResponseListingUntilReplay && responseUploads.length === loseResponseUploadAt
      ? responseUploads[loseResponseUploadAt - 1]?.storedId : '';
    if (deferredId && response.ok && url.pathname === '/storage/list' && url.searchParams.get('resource') === 'responses') {
      const listing = await response.json();
      listing.items = listing.items.filter((entry) => (entry.storageRef?.id || entry.id) !== deferredId);
      response = new Response(JSON.stringify(listing), { status: 200, headers: response.headers });
    }
    if (unavailableSubmit && url.pathname === '/capabilities') {
      const capabilities = await response.json();
      capabilities.session.unavailable = [{ operation: 'submit', reason: 'storage_missing' }];
      response = new Response(JSON.stringify(capabilities), { status: 200, headers: response.headers });
    }
    if (loseResponseUploadAt && responseUpload) {
      const stored = await response.clone().json();
      Object.assign(responseUpload, { requestId: upload.requestId, storedId: stored.id, replayed: stored.replayed === true });
      if (uploadNumber === loseResponseUploadAt) {
        assert.equal(response.status, 200, 'The lost reply follows a successful Worker upload');
        response = new Response(JSON.stringify({ error: 'Synthetic lost upload reply (503)' }), {
          status: 503, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': baseUrl },
        });
      }
    }
    if (responseUpload) responseUpload.status = response.status;
    calls.push({
      path: url.pathname + url.search,
      method: request.method(),
      status: response.status,
      ...(response.ok ? {} : { error: await response.clone().text() }),
    });
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  securityPolicyRuns.push(await installClientSecurityHeaders(context, baseUrl));
  context.on('page', (page) => page.on('worker', (walletWorker) => walletWorkerUrls.add(walletWorker.url())));
  return context;
};
const login = async (page, wallet) => {
  await page.getByTestId('ce-account-login-button').click();
  await page.getByTestId('ce-signin-method-passkey').click();
  await page.getByTestId('ce-passkey-wallet-create').click();
  const display = page.getByTestId('ce-wallet-display');
  await display.waitFor();
  assert.equal((await display.getAttribute('data-ce-wallet-address')).toLowerCase(), wallet.address.toLowerCase());
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
};
const showQuestion = async (page, question, count) => {
  const card = page.getByTestId('ce-pile-active-question');
  await card.waitFor();
  const previous = page.getByRole('button', { name: 'Previous Question', exact: true });
  for (let index = 0; index < count && await previous.isEnabled(); index += 1) await previous.click();
  for (let index = 0; index < count; index += 1) {
    if (await card.getByText(question.record.prompt, { exact: true }).isVisible()) return card;
    if (index + 1 < count) await page.getByRole('button', { name: 'Next Question', exact: true }).click();
  }
  assert.fail(`Question was not shown: ${question.record.prompt}`);
};
const showQuestionList = async (page) => {
  await page.locator('[data-testid="ce-survey-view-all"]:visible, [data-testid="ce-session-questions-full-header"]:visible').first().waitFor();
  const viewAll = page.getByTestId('ce-survey-view-all');
  if (await viewAll.isVisible()) await viewAll.click();
  await page.getByTestId('ce-session-questions-full-header').waitFor();
};
const questionCard = (page, question) => page.locator('[class*="fullQuestionCard"]')
  .filter({ has: page.getByText(question.record.prompt, { exact: true }) });
// waitForFunction ends at whatever a returned promise settles to, even false,
// so the page reads again until every save is stored. A reload before then
// would cancel a tab's save that has not yet committed.
const waitForSavedBookmarks = (page, slug, questionIds) => page.waitForFunction(
  ({ slug, questionIds }) => new Promise((resolve, reject) => {
    const check = () => {
      const open = indexedDB.open('ce_cache_v1');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const read = db.transaction('ce_cache_entries_v1').objectStore('ce_cache_entries_v1').get(`dg:bookmarksCache:${slug}`);
        read.onerror = () => { db.close(); reject(read.error); };
        read.onsuccess = () => {
          db.close();
          if (questionIds.every((id) => read.result?.questions?.includes(id.toLowerCase()))) resolve(true);
          else setTimeout(check, 50);
        };
      };
    };
    check();
  }),
  { slug, questionIds },
);
let page;
const publish = async () => {
  const adminContext = await fixtureContext(adminFixture);
  page = await adminContext.newPage();
  await page.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' });
  await login(page, admin);
  await page.getByTestId('ce-wizard-session-name').fill('Setup smoke session');
  await page.getByTestId('ce-wizard-session-info').fill('Synthetic publication and participant fixture.');
  await page.getByTestId('ce-wizard-secret-openai-key').fill('synthetic-ai-key-not-a-credential');
  await page.getByTestId('ce-wizard-session-header-url-toggle').click();
  await page.getByTestId('ce-wizard-session-header-url').fill(logoUrl);
  // Set up with AI asks for the same in-memory OpenAI key as the field under AI.
  await page.getByTestId('ce-setup-with-ai-open').click();
  assert.equal(await page.getByTestId('ce-setup-ai-openai-key').inputValue(), 'synthetic-ai-key-not-a-credential');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  // Preview suggestions, then remove them before publishing this fixture.
  const suggestions = [
    { questionType: 'quadratic', prompt: 'Where should we invest?', options: ['Accessibility', 'Study rooms'],
      voiceCredits: 25, tags: [] },
    { questionType: 'multichoice', prompt: 'Which days work?', options: ['Saturday', 'Sunday'],
      voiceCredits: null, tags: [] },
  ];
  await page.route('https://api.openai.com/v1/responses', (route) => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': baseUrl },
    json: { output_text: JSON.stringify({ questions: suggestions }) },
  }), { times: 1 });
  await page.getByTestId('ce-setup-more-questions').click();
  const suggest = page.getByTestId('ce-setup-suggest-box');
  const fromContext = suggest.getByRole('button', { name: 'From context', exact: true });
  assert.ok(await fromContext.isDisabled());
  assert.equal(await suggest.getByTestId('ce-setup-suggest-provider').count(), 0);
  await page.getByTestId('ce-setup-context-add-paragraph').click();
  await page.getByLabel('Text 1', { exact: true }).fill('Library spending on accessibility and study rooms.');
  assert.equal(await page.getByTestId('ce-setup-context-add-title').count(), 0);
  assert.equal(await page.getByTestId('ce-setup-context-title').count(), 0);
  assert.ok(await fromContext.isEnabled());
  await fromContext.click();
  const drafts = page.getByTestId('ce-setup-question');
  const draft = drafts.first();
  await draft.getByRole('heading', { name: suggestions[0].prompt }).waitFor();
  const setupTheme = await page.evaluate(() => document.documentElement.getAttribute('data-ce-theme'));
  for (const theme of ['context-engine', 'classic-95', 'civic']) {
    await page.evaluate((value) => document.documentElement.setAttribute('data-ce-theme', value), theme);
    await assertReadable(page.getByTestId('ce-setup-question-types').getByTestId('ce-quadratic-type-preview'));
    await assertReadable(drafts.nth(1).getByText('Saturday', { exact: true }));
  }
  await page.evaluate((value) => value ? document.documentElement.setAttribute('data-ce-theme', value) : document.documentElement.removeAttribute('data-ce-theme'), setupTheme);
  const vote = draft.getByTestId('ce-quadratic-vote-0');
  assert.ok(await vote.isDisabled());
  assert.equal(await vote.evaluate((input) => getComputedStyle(input).opacity), '0',
    'The hidden range input must not cover the voting buttons');
  await draft.getByRole('button', { name: 'Edit suggested question' }).click();
  await draft.getByLabel('Question 1 options, one per line').fill('Accessibility\nReading areas');
  await draft.getByRole('button', { name: 'Done editing' }).click();
  await draft.getByText('Reading areas', { exact: true }).waitFor();
  await drafts.nth(1).getByRole('button', { name: 'Remove question 2' }).click();
  await draft.getByRole('button', { name: 'Remove question 1' }).click();
  assert.equal(await drafts.count(), 0);
  await page.getByTestId('ce-setup-question-json-toggle').click();
  const input = page.getByTestId('ce-setup-question-json-input');
  const add = page.getByTestId('ce-setup-question-json-add');
  await input.fill('[{"prompt":"Pick one","type":"multichoice"}]');
  await add.click();
  assert.equal(await drafts.count(),0, 'An invalid batch leaves the draft alone');
  await input.fill('[{"prompt":"What would you change?","type":"freeform"}]');
  await add.click();
  await draft.getByRole('heading',{name:'What would you change?'}).waitFor();
  await draft.getByRole('button',{name:'Remove question 1'}).click();
  assert.equal(await drafts.count(), 0);
  await page.getByRole('button', { name: 'Remove text 1' }).click();
  // New sessions start public and unencrypted; this run proves the encrypted path.
  await page.getByTestId('ce-setup-more-access').click();
  const encryption = page.getByTestId('ce-setup-encryption');
  assert.equal(await encryption.inputValue(), 'none', 'A new session starts unencrypted');
  await encryption.selectOption('worker_envelope');
  // The prompts an admin writes sit together under AI.
  await page.getByTestId('ce-setup-more-ai').click();
  const questionPrompt = page.getByLabel('Question-generation prompt', { exact: true });
  const guidance = 'Ask about safe paths to school.';
  await questionPrompt.fill('Ask about paths to school.');
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 780 });
  await page.getByRole('button', { name: 'Preview Question-generation prompt' }).press('Enter');
  await assertReadable(page.getByText(/rules on privacy and grounding/));
  const hide = page.getByRole('button', { name: 'Hide preview for Question-generation prompt' });
  assert.ok(await hide.evaluate(({ parentElement: row }) => row.scrollWidth <= row.clientWidth),
    'The prompt label and preview button fit a narrow phone');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'The setup page fits a narrow phone while previewing a prompt');
  await questionPrompt.fill(guidance);
  await hide.press('Space');
  assert.equal(await questionPrompt.inputValue(), guidance);
  await page.setViewportSize(desktop);
  const interviewPrompt = page.getByLabel('Interview steering prompt', { exact: true });
  await page.getByRole('button', { name: 'Preview Interview steering prompt' }).click();
  await interviewPrompt.pressSequentially('Ask why.');
  assert.equal(await interviewPrompt.inputValue(), 'Ask why.');
  await page.getByRole('button', { name: 'Preview Instructions for AI agents' }).click();
  await page.getByTestId('ce-setup-agent-instructions').fill(agentInstructions);
  await page.getByTestId('ce-setup-more-hosting').click();
  await page.getByRole('checkbox', { name: 'Agents (HTTP API)', exact: true }).check();
  await page
    .locator('label')
    .filter({ hasText: 'Allowed origins (comma or newline)' })
    .locator('..')
    .locator('textarea')
    .fill(baseUrl);
  await page.getByTestId('ce-wizard-worker-url').fill(workerOrigin);
  await page.getByTestId('ce-wizard-cloudflare-native-verify').click();
  await page
    .getByText(/Session Worker verified/i)
    .first()
    .waitFor({ timeout: 30000 });
  console.log('Session Worker attachment verified through signed real Worker requests.');
  const create = page.getByTestId('ce-wizard-publish');
  await create.click();
  await create.filter({ hasText: 'Session created' }).waitFor({ timeout: 30000 });
  console.log('Wizard publication completed.');
  const sessionLink = await page.locator('a[href*="/session/"][href*="worker="]').first().getAttribute('href');
  assert(sessionLink, 'Publication returns a portable session link');
  const sessionUrl = new URL(sessionLink, baseUrl);
  const slug = decodeURIComponent(sessionUrl.pathname.split('/').at(-1));
  env.DEFAULT_SESSION_SLUG = slug;
  const workerFetch = (url, init = {}) => worker.fetch(new Request(url, init), env, { waitUntil: () => {} });
  // The instructions written at /new reach the Worker, which serves them as Markdown text.
  const agentGuide = await workerFetch(`${workerOrigin}/llms.txt`);
  assert.equal(agentGuide.status, 200, 'The Worker serves the instructions for AI agents written at /new');
  assert.equal(agentGuide.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(agentGuide.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await agentGuide.text(), agentInstructions);
  const adminClient = createWorkerClient({
    workerOrigin,
    slug,
    trustedOrigins: [baseUrl],
    wallet: admin,
    fetchImpl: workerFetch,
  });
  const config = await adminClient.loadConfig();
  assert.equal(config.sessionName, 'Setup smoke session');
  assert.equal(config.questionsGenPrompt, guidance, 'Only the organiser’s text is saved from the preview');
  assert.equal(config.sessionModeProfile.authority.mode, 'worker_canonical');
  assert.equal(config.sessionModeProfile.encryption.mode, 'worker_envelope');
  assert.equal(config.sessionModeProfile.surfaces.agentHttp, true);
  const agentCaps = await (await workerFetch(`${workerOrigin}/capabilities?slug=${slug}`)).json();
  assert.equal(agentCaps.agentHttp.ready, true);
  assert.equal(agentCaps.agentSessionWrapped.origin, workerOrigin);
  assert.equal(calls.some(call => call.path === '/deploy'), false);
  env.GROUP_KV.values.set(`ce-agent:${adminClient.sessionId}:agent:credential:v2:fixture`, 'synthetic-agent-credential-not-exported');
  assert.ok(config.configRevision, 'The published configuration has a readback revision');
  const seedQuestion = async (prompt) => {
    const question = buildQuestionRecord({
      type: 'binary', prompt, creator: admin.address,
      session: { sessionSlug: slug, sessionId: adminClient.sessionId, sessionName: config.sessionName },
    });
    assert.equal(question.ok, true);
    await adminClient.upload({
      resource: 'questions', data: question.record,
      tags: [
        { name: 'CE-SessionId', value: adminClient.sessionId },
        { name: 'CE-SessionSlug', value: slug },
        { name: 'CE-Resource', value: 'questions' },
        { name: 'CE-ResourceId', value: question.id },
      ],
    });
    return question;
  };
  const question = await seedQuestion('Community decisions should be easier to understand.');
  const memberExchange = await adminClient.request('/api/agent/wrapped/member-exchange', {
    method: 'POST', auth: true, body: { sessionSlug: slug },
  });
  const wrappedRequest = async (path, body) => {
    const response = await workerFetch(`${workerOrigin}${path}?sessionSlug=${encodeURIComponent(slug)}`, {
      method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${memberExchange.token}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  // Reading an encrypted question records its key release, which isn't a statement.
  const statementRows = () => new Map([...env.GROUP_KV.values].filter(([key]) => !key.startsWith('ce-storage-audit:')));
  const beforeStatements = statementRows();
  const wrapped = await wrappedRequest('/api/agent/agent-only/statements');
  assert.equal(Object.hasOwn(wrapped, 'window_id'), false);
  assert.deepEqual(statementRows(), beforeStatements, 'Wrapped reads must not write shared statements');
  const statement = wrapped.statements.find(row => row.statement_id === question.id);
  assert.equal(statement.text, question.record.prompt);
  const answersBeforeWrapped = await adminClient.listAll('responses', { mine: true });
  const wrappedBody = { run_id: 'continuous-space-smoke', request_id: 'continuous-space-answer',
    agent_metadata: { model: 'synthetic-smoke-model', scaffold_version: 'smoke-v1' },
    answers: [{ statement_id: statement.statement_id, statement_version: statement.statement_version,
      answer: { value: 'agree' }, confidence: 80 }] };
  assert.equal((await wrappedRequest('/api/agent/agent-only/answers/bulk', wrappedBody)).accepted, 1);
  assert.equal((await wrappedRequest('/api/agent/agent-only/answers/bulk', wrappedBody)).replay, true);
  const savedResearch = [...env.GROUP_KV.values].filter(([key]) => key.includes(':answer-event:')).map(([, value]) => JSON.parse(value));
  assert.equal(savedResearch.length, 1);
  assert.deepEqual(savedResearch[0].statement, statement);
  assert.deepEqual(await adminClient.listAll('responses', { mine: true }), answersBeforeWrapped,
    'Wrapped research must remain separate from ordinary participant responses');
  console.log('Continuous Wrapped statements, exact saved wording, replay and separate research storage verified.');
  const participantFixture = passkeyFixture('participant');
  const participant = participantFixture.wallet;
  const participantContext = await fixtureContext(participantFixture);
  page = await participantContext.newPage();
  await page.goto(sessionUrl.href, { waitUntil: 'domcontentloaded' });
  await login(page, participant);
  await page.getByText(question.record.prompt, { exact: true }).first().waitFor();
  // The Logo set at /new takes the Context Engine logo's place at the top left, still the home link.
  const homeLink = page.getByRole('link', { name: 'Context Engine home' });
  assert.equal(await homeLink.getByTestId('ce-session-logo').count(), 1, 'The home link draws the session Logo');
  await page.waitForFunction(() => document.querySelector('[data-testid="ce-session-logo"]')?.naturalWidth > 0);
  console.log('The Logo set at /new is drawn in place of the Context Engine logo.');
  const answer = 'Agree';
  await page.getByTestId('ce-pile-active-question').getByText(answer, { exact: true }).click();
  assert.equal(await page.getByRole('radio', { name: answer, exact: true }).isChecked(), true);
  await page.getByTestId('ce-survey-submit').click();
  await page.getByTestId('ce-survey-submitted-indicator').first().waitFor();
  console.log('Fresh participant submitted an answer through the browser.');
  await page.reload({ waitUntil: 'domcontentloaded' });
  // The question shows before the saved answer loads: wait until the answer is checked, not only shown.
  await page.getByRole('radio', { name: answer, exact: true, checked: true }).waitFor();
  console.log('The participant answer survived reload.');
  await page.getByTestId('ce-session-results-toggle').click();
  await page.getByRole('button', { name: /Raw Results/i }).click();
  await page.getByRole('heading', { name: 'Question Results', exact: true }).first().waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await page
    .getByTestId('ce-polis-all-questions')
    .getByText(/^Agree: 1\s*\/\s*Unsure: 0\s*\/\s*Disagree: 0\s*\/\s*Responses: 1$/)
    .waitFor();
  const showReportSettings = page.getByRole('button', { name: 'Show report settings', exact: true });
  if (await showReportSettings.isVisible()) await showReportSettings.click();
  // The projection sits behind the Participants Graph's gear.
  const graphSettings = page.getByRole('button', { name: 'Graph settings', exact: true });
  if ((await graphSettings.getAttribute('aria-expanded')) !== 'true') await graphSettings.click();
  await page.getByRole('combobox').filter({ has: page.locator('option[value="POLIS"]') }).selectOption('POLIS');
  const analyze = page.getByTestId('ce-polis-analyze-clusters');
  failSponsoredAnalysis = true;
  await analyze.click();
  await page.getByText(/Couldn’t analyze this cluster: Synthetic sponsored analysis outage/).waitFor();
  assert.ok(aiProviderCalls.length >= 2, 'Both thinking and fast attempts reached the sponsored Worker provider');
  assert.ok(aiProviderCalls.every((call) => call.failed));
  failSponsoredAnalysis = false;
  await analyze.click();
  await page.getByText('Cluster 0: Shared infrastructure', { exact: true }).waitFor();
  await page.getByText('The sponsored model described this group from its recorded votes.', { exact: true }).waitFor();
  assert.equal(aiProviderCalls.at(-1).failed, false);
  assert.equal(await page.getByText(/Couldn’t analyze this cluster/).count(), 0);
  console.log('Polis group analysis used the sponsored Worker key and recovered from a provider failure.');
  const makeClient = (wallet) =>
    createWorkerClient({
      workerOrigin,
      slug,
      trustedOrigins: [baseUrl],
      wallet,
      fetchImpl: workerFetch,
    });
  const participantClient = makeClient(participant);
  const saved = await participantClient.listAll('responses', { mine: true });
  assert.equal(saved.complete, true);
  assert.equal(saved.items.length, 1, 'One browser submission produces one stored response');
  const responseId = saved.items[0].storageRef.id;
  const responseRecord = await participantClient.read(responseId);
  assert.equal(responseRecord.questionID, question.id);
  assert.equal(responseRecord.answer.value, answer);
  assert.equal(responseRecord.responder.toLowerCase(), participant.address.toLowerCase());
  assert.deepEqual(
    await adminClient.read(responseId),
    responseRecord,
    'The session admin may read the submitted response',
  );
  // A new session shows every answer to its signed-in members, and none to visitors.
  const member = makeClient(ethers.Wallet.createRandom());
  assert.deepEqual(
    (await member.listAll('responses')).items.map((item) => item.storageRef.id),
    [responseId],
    'Another signed-in member sees the response listed',
  );
  assert.deepEqual(await member.read(responseId), responseRecord, 'Another signed-in member may read the response');
  for (const path of [`/storage/read?id=${encodeURIComponent(responseId)}`, '/storage/list?resource=responses']) {
    const anonymous = await workerFetch(`${workerOrigin}${path}`, { headers: { 'X-Group-Slug': slug } });
    assert.equal(anonymous.status, 403, `A signed-out visitor is refused ${path}`);
  }
  assert.equal(
    [...env.GROUP_KV.values].some(([key, value]) => key.startsWith('ce-storage') && String(value).includes(question.record.prompt)),
    false,
    'The stored encrypted payloads do not contain the question plaintext',
  );
  await page.screenshot({
    path: `${outputDir}/participant-results.png`,
    fullPage: true,
    timeout: 10000,
  });

  const secondQuestion = await seedQuestion('Community proposals should include their expected costs.');
  const retryFixture = passkeyFixture('partial-submit-participant');
  const responseUploads = [];
  const retryContext = await fixtureContext(retryFixture, { failResponseUploadAt: 2, responseUploads });
  page = await retryContext.newPage();
  await page.goto(sessionUrl.href, { waitUntil: 'domcontentloaded' });
  await login(page, retryFixture.wallet);
  const questions = [question, secondQuestion];
  for (const entry of questions) {
    const card = await showQuestion(page, entry, questions.length);
    await card.getByText(answer, { exact: true }).click();
  }
  for (const entry of questions) {
    const card = await showQuestion(page, entry, questions.length);
    assert.equal(await card.getByRole('radio', { name: answer, exact: true }).isChecked(), true);
  }
  await page.getByTestId('ce-survey-submit').click();
  const partialError = page.getByText(/Some answers didn't save \(/);
  await partialError.waitFor();
  assert.equal(responseUploads.length, 2, 'The first submit attempts both answers once');
  assert.deepEqual(responseUploads.map(({ status }) => status), [200, 503]);
  const unsaved = questions.find((entry) => entry.id === responseUploads[1].questionId);
  assert.ok(unsaved, 'The failed upload names one of the answered questions');
  assert.ok((await partialError.innerText()).includes(unsaved.record.prompt), 'The error names the unsaved question');
  assert.equal(await page.getByTestId('ce-survey-submit').isVisible(), true, 'Partial success keeps Submit visible');
  const retryClient = makeClient(retryFixture.wallet);
  const partialSaved = await retryClient.listAll('responses', { mine: true });
  assert.equal(partialSaved.items.length, 1, 'The answer stored before the outage remains saved');
  await page.getByTestId('ce-survey-submit').click();
  await partialError.waitFor({ state: 'hidden' });
  await page.getByTestId('ce-survey-submitted-indicator').first().waitFor();
  assert.deepEqual(responseUploads.slice(2), [{ questionId: unsaved.id, status: 200 }], 'Retry uploads only the unsaved answer');
  const retrySaved = await retryClient.listAll('responses', { mine: true });
  assert.equal(retrySaved.complete, true);
  assert.equal(retrySaved.items.length, 2, 'The completed retry stores exactly two answers');
  const retryRecords = await Promise.all(retrySaved.items.map((entry) => retryClient.read(entry.storageRef.id)));
  assert.deepEqual(retryRecords.map((entry) => entry.questionID).sort(), questions.map((entry) => entry.id).sort());
  assert.ok(retryRecords.every((entry) => entry.answer.value === answer));
  console.log('Partial submission kept the first answer and retried only the unsaved answer.');

  for (const prompt of [
    'Residents should have time to review local proposals.',
    'Meeting notes should be available in plain language.',
    'Public feedback should receive a clear response.',
    'Community projects should report their progress.',
  ]) questions.push(await seedQuestion(prompt));
  const tabA = page;
  const tabB = await retryContext.newPage();
  await Promise.all([tabA.reload({ waitUntil: 'domcontentloaded' }), tabB.goto(sessionUrl.href, { waitUntil: 'domcontentloaded' })]);
  for (const tab of [tabA, tabB]) {
    await tab.getByRole('group', { name: /^Question \d+ of 6$/ }).waitFor();
    assert.equal(await tab.evaluate(() => typeof navigator.locks?.request), 'function');
    await showQuestionList(tab);
  }
  const bookmarked = [];
  for (let pair = 0; pair < questions.length; pair += 2) {
    const cards = [questionCard(tabA, questions[pair]), questionCard(tabB, questions[pair + 1])];
    await Promise.all(cards.map((card) => card.getByRole('button', { name: 'Bookmark question', exact: true }).click()));
    bookmarked.push(questions[pair], questions[pair + 1]);
    await waitForSavedBookmarks(tabA, slug, bookmarked.map((entry) => entry.id));
    await Promise.all([tabA.reload({ waitUntil: 'domcontentloaded' }), tabB.reload({ waitUntil: 'domcontentloaded' })]);
    for (const tab of [tabA, tabB]) {
      page = tab;
      await showQuestionList(tab);
      for (const entry of bookmarked) {
        const card = questionCard(tab, entry);
        const bookmark = card.getByRole('button', { name: 'Remove bookmark', exact: true });
        await bookmark.waitFor();
        assert.equal(await bookmark.getAttribute('aria-pressed'), 'true', 'Both reloaded tabs retain every bookmark');
      }
    }
  }
  console.log('Two tabs retained all six concurrent bookmarks across three reloads.');
  await page.screenshot({ path: `${outputDir}/participant-bookmarks.png`, fullPage: true, timeout: 10000 });

  const lostReplyFixture = passkeyFixture('lost-reply-participant');
  const lostReplyUploads = [];
  const lostReplyContext = await fixtureContext(lostReplyFixture, { loseResponseUploadAt: 2, deferLostResponseListingUntilReplay: true, responseUploads: lostReplyUploads });
  page = await lostReplyContext.newPage();
  await page.goto(sessionUrl.href, { waitUntil: 'domcontentloaded' });
  await login(page, lostReplyFixture.wallet);
  for (const entry of questions.slice(0, 2)) {
    const card = await showQuestion(page, entry, questions.length);
    await card.getByText(answer, { exact: true }).click();
  }
  await page.getByTestId('ce-survey-submit').click();
  const lostReplyError = page.getByText(/Some answers didn't save \(/);
  await lostReplyError.waitFor();
  assert.deepEqual(lostReplyUploads.map(({ status }) => status), [200, 503]);
  const lostReplyClient = makeClient(lostReplyFixture.wallet);
  assert.equal((await lostReplyClient.listAll('responses', { mine: true })).items.length, 2, 'Both answers were stored before the reply was lost');
  await page.getByTestId('ce-survey-submit').click();
  await lostReplyError.waitFor({ state: 'hidden' });
  await page.getByTestId('ce-survey-submitted-indicator').first().waitFor();
  assert.equal(lostReplyUploads.length, 3, 'Only the answer with a lost reply is retried');
  assert.equal(lostReplyUploads[2].requestId, lostReplyUploads[1].requestId);
  assert.equal(lostReplyUploads[2].storedId, lostReplyUploads[1].storedId);
  assert.equal(lostReplyUploads[2].replayed, true, 'The Worker replays its settled receipt');
  const restoredReplies = await lostReplyClient.listAll('responses', { mine: true });
  assert.equal(restoredReplies.items.length, 2, 'A lost reply retry creates no duplicate record');
  const savedReplies = await Promise.all(restoredReplies.items.map((entry) => lostReplyClient.read(entry.storageRef.id)));
  assert.deepEqual(savedReplies.map((entry) => entry.questionID).sort(), questions.slice(0, 2).map((entry) => entry.id).sort());
  await page.screenshot({ path: `${outputDir}/participant-lost-reply.png`, fullPage: true, timeout: 10000 });
  console.log('A lost upload reply replayed the original reference without another stored answer.');
  const reloadRecoveryStartedAt = performance.now();
  const reloadRecoveryUploads = {};
  for (const mode of ['lost', 'failed']) {
    const fixture = passkeyFixture(`reload-${mode}-participant`);
    const uploads = [];
    reloadRecoveryUploads[mode] = uploads;
    const context = await fixtureContext(fixture, {
      ...(mode === 'lost' ? { loseResponseUploadAt: 2 } : { failResponseUploadAt: 2 }),
      responseUploads: uploads,
    });
    page = await context.newPage();
    await page.goto(sessionUrl.href, { waitUntil: 'domcontentloaded' });
    await login(page, fixture.wallet);
    for (const entry of questions.slice(0, 2)) {
      const card = await showQuestion(page, entry, questions.length);
      await card.getByText(answer, { exact: true }).click();
    }
    await page.getByTestId('ce-survey-submit').click();
    await page.getByText(/Some answers didn't save \(/).waitFor();
    assert.deepEqual(uploads.map(({ status }) => status), [200, 503]);
    const client = makeClient(fixture.wallet);
    assert.equal((await client.listAll('responses', { mine: true })).items.length, mode === 'lost' ? 2 : 1);
    await page.reload({ waitUntil: 'domcontentloaded' });
    for (const entry of questions.slice(0, 2)) {
      const card = await showQuestion(page, entry, questions.length);
      await card.getByRole('radio', { name: answer, exact: true, checked: true }).waitFor()
        .catch(() => assert.fail(`${mode}: saved answers and unsaved drafts survive reload`));
    }
    if (mode === 'lost') {
      await page.getByTestId('ce-survey-submit').waitFor({ state: 'hidden' });
      assert.equal(await page.getByTestId('ce-survey-submit').isVisible(), false, 'Hydrated saved answers offer nothing to resend');
      assert.equal(uploads.length, 2, 'Reload does not resend either stored answer');
    } else {
      await page.getByTestId('ce-survey-submit').click();
      await page.getByTestId('ce-survey-submitted-indicator').first().waitFor();
      assert.deepEqual(uploads.slice(2), [{ questionId: uploads[1].questionId, status: 200 }],
        'After reload, only the unsaved draft uploads');
    }
    const stored = await client.listAll('responses', { mine: true });
    assert.equal(stored.complete, true);
    assert.equal(stored.items.length, 2, `${mode}: reload recovery leaves exactly two records`);
    const records = await Promise.all(stored.items.map((entry) => client.read(entry.storageRef.id)));
    assert.deepEqual(records.map((entry) => entry.questionID).sort(), questions.slice(0, 2).map((entry) => entry.id).sort());
    await page.screenshot({ path: `${outputDir}/participant-reload-${mode}.png`, fullPage: true, timeout: 10000 });
    await context.close();
  }
  const reloadRecoveryElapsedMs = Math.round(performance.now() - reloadRecoveryStartedAt);
  console.log(`Reload recovery kept saved answers and retried only the unsaved draft in ${reloadRecoveryElapsedMs}ms.`);
  const unavailableFixture = passkeyFixture('readiness-participant');
  const unavailableUploads = [];
  const unavailableContext = await fixtureContext(unavailableFixture, { unavailableSubmit: true, responseUploads: unavailableUploads });
  page = await unavailableContext.newPage();
  await page.goto(sessionUrl.href, { waitUntil: 'domcontentloaded' });
  await login(page, unavailableFixture.wallet);
  const unavailableCard = await showQuestion(page, question, questions.length);
  await unavailableCard.getByText(answer, { exact: true }).click();
  await page.getByTestId('ce-survey-submit').click();
  await page.getByText(/The session Worker is missing its storage index/).first().waitFor();
  assert.equal(unavailableUploads.length, 0, 'Explicit readiness refusal blocks before any answer upload');
  const retainedCard = await showQuestion(page, question, questions.length);
  assert.equal(await retainedCard.getByRole('radio', { name: answer, exact: true }).isChecked(), true, 'A readiness refusal retains the draft');
  page = await adminContext.newPage();
  const adminUrl = new URL('/admin', baseUrl);
  adminUrl.searchParams.set('sessionId', adminClient.sessionId);
  adminUrl.searchParams.set('sessionSlug', slug);
  adminUrl.searchParams.set('worker', workerOrigin);
  // Backups and diagnostics are rows of the console's Hosting part; the address opens the first.
  adminUrl.searchParams.set('part', 'hosting');
  adminUrl.searchParams.set('open', 'backup');
  await page.goto(adminUrl.href, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('ce-admin-session-backup').waitFor();
  await page.getByRole('button', { name: 'Toggle Session diagnostics section' }).click();
  const diagnostics = page.getByTestId('ce-admin-session-diagnostics');
  await diagnostics.getByTestId('ce-admin-diagnostics-refresh').click();
  await diagnostics.getByText('Settled upload receipts', { exact: true }).waitFor();
  const diagnosticValue = (label) => diagnostics.locator('dt').filter({ hasText: label }).locator('+ dd').innerText();
  assert.equal(await diagnosticValue('Pending upload leases'), '0');
  assert.equal(await diagnosticValue('Settled upload receipts'), '9', 'Diagnostics count all nine settled answers across five participants');
  assert.equal(await diagnosticValue('Config projection repair'), 'Not pending');
  const downloaded = page.waitForEvent('download', { timeout: 120000 });
  await page.getByTestId('ce-admin-backup-download').click();
  const backupPath = `${outputDir}/session-backup.jsonl`;
  await (await downloaded).saveAs(backupPath);
  const backupPages = (await readFile(backupPath, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(backupPages.at(-1).manifest.complete, true);
  assert.equal(JSON.stringify(backupPages).includes('synthetic-agent-credential-not-exported'), false);
  assert.equal(JSON.stringify(backupPages).includes(env.AGENT_MANAGED_ROOT_SECRET), false);
  assert.ok(backupPages.flatMap((entry) => entry.entries).some((entry) => entry.kind === 'payload'));
  await page.getByTestId('ce-admin-backup-file').setInputFiles(backupPath);
  await page.getByRole('status').filter({ hasText: 'Ready to restore' }).waitFor();
  await page.getByTestId('ce-admin-backup-restore').click();
  await page.getByRole('alert').filter({ hasText: 'This Worker already has data. Check restore status or use a new Worker.' }).waitFor();
  const sourceAdminPage = page;
  // Interrupt cleanup after commit, before the restored config is published.
  let interruptCleanup = true;
  class InterruptedRestore extends SessionWriteCoordinator {
    constructor(state, bindings) {
      super(state, bindings);
      const remove = state.storage.delete;
      state.storage.delete = async (key) => {
        const deleted = await remove(key);
        if (interruptCleanup && typeof key === 'string' && key.includes(':journal:index:')) {
          interruptCleanup = false;
          throw new Error('Interrupted restore cleanup');
        }
        return deleted;
      };
    }
  }
  const restoreEnv = installSessionCoordinatorBinding({
    GROUP_KV: kv(), CE_STORAGE_IN_GROUP_KV: '1', DEFAULT_SESSION_SLUG: slug,
    BOOTSTRAP_ADMIN_ADDRESS: admin.address, LOGIN_TRUSTED_ORIGINS: baseUrl, ADMIN_TRUSTED_ORIGINS: baseUrl,
    TOKEN_HMAC_SECRET: 'synthetic-fresh-restore-token-key', CE_STORAGE_ENVELOPE_KEK: env.CE_STORAGE_ENVELOPE_KEK,
  }, InterruptedRestore);
  const restoreContext = await fixtureContext(adminFixture, { workerEnv: restoreEnv });
  page = await restoreContext.newPage();
  await page.goto(adminUrl.href, { waitUntil: 'domcontentloaded' });
  await login(page, admin);
  await page.getByTestId('ce-admin-session-backup').waitFor();
  await page.getByTestId('ce-admin-backup-file').setInputFiles(backupPath);
  await page.getByRole('status').filter({ hasText: 'Ready to restore' }).waitFor();
  const adoptID = page.getByRole('checkbox', { name: /Adopt the backup session ID.*Required/ });
  const restoreButton = page.getByTestId('ce-admin-backup-restore');
  assert.equal(await restoreButton.isEnabled(), false, 'A new Worker needs explicit session ID adoption');
  await page.getByRole('button', { name: 'About Session ID' }).click();
  await page.getByRole('tooltip').filter({ hasText: 'keeps the original session ID' }).waitFor();
  assert.equal(await adoptID.isChecked(), false, 'Reading restore help never changes the session ID choice');
  await adoptID.check();
  await restoreButton.click();
  await page.getByRole('alert').filter({ hasText: 'Interrupted restore cleanup' }).waitFor({ timeout: 120000 });
  assert.equal(await restoreEnv.GROUP_KV.get(`session:${slug}:config`), null);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('ce-admin-backup-status').click();
  await page.getByRole('status').filter({ hasText: 'Restore complete.' }).waitFor({ timeout: 120000 });
  assert.deepEqual([...restoreEnv.GROUP_KV.values].filter(([key]) => key.startsWith(`ce-storage:${slug}:`)).sort(),
    [...env.GROUP_KV.values].filter(([key]) => key.startsWith(`ce-storage:${slug}:`)).sort(), 'Fresh restore preserves every metadata record');
  assert.equal([...restoreEnv.GROUP_KV.values.keys()].some(key => key.startsWith(`ce-agent:${adminClient.sessionId}:`)), false);
  const restoredAgentCaps = await (await worker.fetch(new Request(`${workerOrigin}/capabilities?slug=${slug}`), restoreEnv)).json();
  assert.equal(restoredAgentCaps.agentHttp.ready, false, 'Restored session needs fresh agent resources and credentials');
  await page.getByTestId('ce-admin-session-backup').screenshot({ path: `${outputDir}/admin-backup-restore.png`, timeout: 10000 });

  // Verify the restored session is editable. Export with Context collapsed,
  // then save the imported settings before publishing the separate question.
  const settingsUrl = new URL(sessionUrl.href);
  settingsUrl.pathname += '/settings';
  await page.goto(settingsUrl.href, { waitUntil: 'domcontentloaded' });
  const downloadTemplate = page.waitForEvent('download');
  await page.getByTestId('ce-template-export').click();
  const template = JSON.parse(await readFile(await (await downloadTemplate).path(), 'utf8'));
  const templatePrompt = 'Should the group repeat this exercise?';
  const importQuestions = async (questions, settings = template) => {
    await page.getByTestId('ce-template-import').click();
    await page.getByTestId('ce-template-paste').fill(JSON.stringify({ ...settings, questions }));
    await page.getByRole('button', { name: 'Check', exact: true }).click();
    await page.getByTestId('ce-template-import-apply').click();
  };
  const addQuestions = page.getByTestId('ce-setup-questions-publish');
  await importQuestions(
    [5, 10].map((max) => ({ type: 'rating', prompt: 'How useful?', scale: { min: 1, max } })),
    { format: template.format },
  );
  assert.equal(await page.getByTestId('ce-wizard-session-name').inputValue(), template.sessionName);
  assert.ok(await page.getByTestId('ce-session-settings-save').isDisabled(), 'A question file leaves settings alone');
  await addQuestions.click();
  // A session made here keeps random question IDs, where two questions that read the same are refused as the same.
  await page.getByTestId('ce-setup-questions-status').filter({ hasText: 'Questions 1 and 2 are the same.' }).waitFor();
  assert.match(await addQuestions.innerText(), /Add 2 questions/);
  template.sessionName = 'Updated smoke session';
  await importQuestions([{ type: 'binary', prompt: templatePrompt }]);
  await addQuestions.waitFor();
  await page.getByTestId('ce-session-settings-save').click();
  await page.getByTestId('ce-settings-status').filter({ hasText: /^Settings saved\.$/ }).waitFor();
  assert.equal(await page.getByTestId('ce-wizard-session-name').inputValue(), template.sessionName);
  assert.match(await addQuestions.innerText(), /Add 1 question/);
  await addQuestions.click();
  await page.getByText('Added 1 question.', { exact: true }).waitFor();
  assert.equal(await addQuestions.count(), 0);
  console.log('Settings save retained the imported question until separate publication.');

  await restoreContext.close();
  page = sourceAdminPage;
  const originalTheme = await page.evaluate(() => document.documentElement.getAttribute('data-ce-theme'));
  for (const theme of ['context-engine', 'classic-95', 'civic']) {
    await page.evaluate((value) => document.documentElement.setAttribute('data-ce-theme', value), theme);
    await page.getByTestId('ce-admin-session-backup').screenshot({ path: `${outputDir}/admin-backup-${theme}.png` });
    await diagnostics.screenshot({ path: `${outputDir}/admin-diagnostics-${theme}.png` });
  }
  await page.evaluate((value) => value ? document.documentElement.setAttribute('data-ce-theme', value) : document.documentElement.removeAttribute('data-ce-theme'), originalTheme);
  console.log('Admin downloaded a complete JSONL backup, refused a live target, and restored a fresh target through signed requests.');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('ce-admin-recovery-key-show').click();
  const keyDialog = page.getByRole('dialog', { name: 'Recovery key', exact: true });
  await keyDialog.waitFor();
  assert.equal(await keyDialog.getByRole('button').first().getAttribute('data-testid'), 'ce-recovery-key-download');
  const keyInput = keyDialog.getByLabel('Recovery key', { exact: true });
  assert.ok(await keyInput.isHidden());
  assert.equal(await keyInput.getAttribute('type'), 'password');
  await page.waitForFunction(() => { const dialog = document.querySelector('[role=dialog]'); return dialog && getComputedStyle(dialog).opacity === '1'; });
  await page.getByRole('dialog').locator('.modal-content').screenshot({ path: `${outputDir}/recovery-key-masked.png` });
  for (const theme of ['context-engine', 'classic-95', 'civic']) {
    await page.evaluate((value) => document.documentElement.setAttribute('data-ce-theme', value), theme);
    await page.getByRole('dialog').locator('.modal-content').screenshot({ path: `${outputDir}/recovery-key-${theme}.png` });
  }
  await page.evaluate((value) => value ? document.documentElement.setAttribute('data-ce-theme', value) : document.documentElement.removeAttribute('data-ce-theme'), originalTheme);
  const keyDownload = page.waitForEvent('download');
  await page.getByTestId('ce-recovery-key-download').click();
  const keyPath = `${outputDir}/synthetic-recovery-key.txt`;
  await (await keyDownload).saveAs(keyPath);
  const keyFile = await readFile(keyPath, 'utf8');
  assert.ok(await keyDialog.isVisible(), 'The download still needs a separate confirmation');
  assert.ok(keyFile.includes(env.CE_STORAGE_ENVELOPE_KEK));
  assert.ok(keyFile.includes(slug) && keyFile.includes(workerOrigin) && keyFile.includes('Fingerprint:'));
  const persisted = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
  assert.ok(!persisted.includes(env.CE_STORAGE_ENVELOPE_KEK), 'The exported recovery key is not persisted in browser storage');
  await page.getByTestId('ce-recovery-key-saved').click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  console.log('Admin confirmed recovery-key export and downloaded a private copy without browser persistence.');

  page = await adminContext.newPage();
  await page.goto(sessionUrl.href, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('ce-survey-create-toggle-pile').click();
  const authoring = page.getByTestId('ce-create-panel');
  await authoring.waitFor();
  const manual = authoring.getByRole('button', { name: 'Manual', exact: true });
  if (await manual.isVisible()) await manual.click();
  await page.evaluate(() => {
    localStorage.setItem('unfinishedSurvey', JSON.stringify({ title: 'General draft' }));
    const setItem = Storage.prototype.setItem;
    window.__ceRestoreDraftStorage = () => { Storage.prototype.setItem = setItem; };
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('unfinishedSurvey')) throw new DOMException('Synthetic full draft storage', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (value) => { window.__ceCopiedDraft = value; },
    } });
    // The page copies with the copy command first, on a hidden field holding the text, and only then the clipboard.
    document.execCommand = (command) => {
      if (command !== 'copy') return false;
      window.__ceCopiedDraft = document.activeElement?.value;
      return true;
    };
  });
  await authoring.getByRole('button', { name: 'Add Freeform question', exact: true }).click();
  const draftPrompt = 'Which local draft should survive a storage outage?';
  await authoring.getByRole('textbox', { name: 'Question prompt', exact: true }).fill(draftPrompt);
  const draftNotice = authoring.getByTestId('ce-create-draft-save-notice');
  await draftNotice.getByText('Draft could not be saved in this browser.', { exact: true }).waitFor();
  await draftNotice.getByRole('button', { name: 'Copy draft', exact: true }).click();
  const copiedDraft = JSON.parse(await page.evaluate(() => window.__ceCopiedDraft));
  assert.equal(copiedDraft.questions[0].prompt, draftPrompt);
  assert.ok(await draftNotice.isVisible(), 'Copying does not claim the browser save succeeded');
  await page.evaluate(() => {
    document.execCommand = () => false;
    navigator.clipboard.writeText = async () => { throw new Error('Synthetic clipboard denial'); };
  });
  const draftDownload = page.waitForEvent('download');
  await draftNotice.getByRole('button', { name: 'Copy draft', exact: true }).click();
  const draftPath = `${outputDir}/authoring-draft.json`;
  await (await draftDownload).saveAs(draftPath);
  assert.equal(JSON.parse(await readFile(draftPath, 'utf8')).questions[0].prompt, draftPrompt);
  const draftTheme = await page.evaluate(() => document.documentElement.getAttribute('data-ce-theme'));
  for (const theme of ['context-engine', 'classic-95', 'civic']) {
    await page.evaluate((value) => document.documentElement.setAttribute('data-ce-theme', value), theme);
    await assertReadable(draftNotice);
    for (const control of ['Retry', 'Copy draft']) {
      await draftNotice.getByRole('button', { name: control, exact: true }).hover();
      await assertReadable(draftNotice);
      await draftNotice.getByRole('button', { name: control, exact: true }).focus();
      await assertReadable(draftNotice);
    }
    await draftNotice.screenshot({ path: `${outputDir}/authoring-draft-${theme}.png` });
  }
  await page.evaluate((value) => value ? document.documentElement.setAttribute('data-ce-theme', value) : document.documentElement.removeAttribute('data-ce-theme'), draftTheme);
  const unloadWarning = page.waitForEvent('dialog');
  const cancelledReload = page.reload().catch(() => null);
  const warning = await unloadWarning;
  assert.equal(warning.type(), 'beforeunload');
  await warning.dismiss();
  await cancelledReload;
  assert.equal(await authoring.getByRole('textbox', { name: 'Question prompt', exact: true }).inputValue(), draftPrompt);
  await page.evaluate(() => window.__ceRestoreDraftStorage());
  await draftNotice.getByRole('button', { name: 'Retry', exact: true }).click();
  await draftNotice.waitFor({ state: 'hidden' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('ce-survey-create-toggle-pile').click();
  await authoring.waitFor();
  assert.equal(await authoring.getByRole('textbox', { name: 'Question prompt', exact: true }).inputValue(), draftPrompt);
  assert.equal(await draftNotice.count(), 0);

  // Hold the autosave timer so only beforeunload can persist the last edit.
  const clockStart = Date.now();
  await page.clock.install({ time: clockStart });
  await page.clock.pauseAt(clockStart + 10000);
  const finalPrompt = 'Does the last edit survive an immediate reload?';
  const promptField = authoring.getByRole('textbox', { name: 'Question prompt', exact: true });
  await promptField.fill(finalPrompt);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.clock.resume();
  await page.getByTestId('ce-survey-create-toggle-pile').click();
  await authoring.waitFor();
  assert.equal(await promptField.inputValue(), finalPrompt);
  assert.equal(await page.evaluate(() => localStorage.getItem('unfinishedSurvey')), JSON.stringify({ title: 'General draft' }));
  console.log('Authoring save failure stayed visible through copy/download, warned on unload, then Retry persisted the draft across reload.');

  assert.deepEqual(securityPolicyRuns.flat(), [], 'Publication, passkey signing and reloads must have no CSP violations');
  assert.ok([...walletWorkerUrls].some((url) => new URL(url).origin === new URL(baseUrl).origin && /\/assets\/sessionWorker-[^/]+\.js$/.test(new URL(url).pathname)),
    `The passkey wallet module worker must start under CSP: ${JSON.stringify([...walletWorkerUrls])}`);
  const elapsedMs = Math.round(performance.now() - startedAt);
  await writeFile(
    `${outputDir}/result.json`,
    JSON.stringify(
      {
        ok: true,
        baseUrl,
        configRevision: config.configRevision,
        elapsedMs,
        checks: [
          'authoring draft failure notice, copy/download, unload warning, retry and reload before autosave',
          'real static CSP without violations across the publication journey',
          'passkey wallet module worker startup and signed requests under CSP',
          'signed Worker verification',
          'wizard publication and config readback',
          'settings template export, import, save and separate question publication',
          'continuous Wrapped reads without shared writes, exact saved wording, replay and separate research',
          'fresh-context answer submission',
          'reload persistence',
          'participant Results UI',
          'Polis sponsored group analysis, visible provider failure and successful retry without a personal key',
          'author and admin readback',
          'other-participant and anonymous denial',
          'encrypted storage',
          'partial submission and unsaved-only retry',
          'lost upload reply replays the original reference with no duplicate',
          'lost reply then reload hydrates both saved answers without resending',
          'failed upload then reload keeps the unsaved draft and uploads it once',
          'three concurrent two-tab bookmark pairs survive reload',
          'explicit submit readiness refusal retains the draft without uploading',
          'admin JSONL download, live-target refusal and signed restore into an empty target',
          'admin diagnostics across five participant receipt stores',
          'confirmed masked recovery-key download without browser persistence',
          'backup and recovery-key screenshots in all three themes',
        ],
        securityPolicyViolations: securityPolicyRuns.flat(),
        walletWorkerUrls: [...walletWorkerUrls],
        aiProviderCalls,
        responseUploads,
        lostReplyUploads,
        reloadRecoveryUploads,
        reloadRecoveryElapsedMs,
        calls,
      },
      null,
      2,
    ),
  );
  console.log(
    `Session publication smoke passed in ${elapsedMs}ms: publication, instructions for AI agents, saved answers, partial retry, lost reply, Results, permissions, two-tab bookmarks, backup/restore, and recovery-key custody.`,
  );
};

try {
  if (process.argv.includes('--voice-groups')) {
    const { checkVoiceGroups } = await import('./lib/check-voice-groups.mjs');
    await checkVoiceGroups({ admin, baseUrl, env, fixtureContext, adminFixture, login, workerOrigin, passkeyFixture });
    assert.deepEqual(securityPolicyRuns.flat(), []);
  } else {
    await publish();
  }
} catch (error) {
  if (page) {
    await page
      .screenshot({
        path: `${outputDir}/failure.png`,
        fullPage: true,
        timeout: 5000,
      })
      .catch(() => {});
    console.error((await page.locator('body').innerText()).slice(-14000));
  }
  console.error(JSON.stringify(calls));
  throw error;
} finally {
  await browser.close();
  globalThis.fetch = originalFetch;
}

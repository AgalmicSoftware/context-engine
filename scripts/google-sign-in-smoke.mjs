// Run with node scripts/google-sign-in-smoke.mjs after building the client. All routes are fulfilled
// from the build or synthetic providers, including Google, Drive and the session. No credentials needed.
import { createHash } from 'node:crypto';
import { normalizePublicInterviewQuestions } from '../shared/interviewQuestionCatalog.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium, webkit } from 'playwright';
import { readClientSecurityHeaders } from './lib/client-security-headers.js';
import { inspectSessionSelectorLayout } from './session-selector-layout-smoke.mjs';

const site = 'https://contextengine.sh';
const folder = 'https://www.googleapis.com/auth/drive.appdata';
const config = JSON.parse(readFileSync(new URL('../client/src/variables/demo/demo_sessions.json', import.meta.url)))[
  'demo-sh'
];
const build = new URL('../client/build/', import.meta.url);
const headers = readClientSecurityHeaders();
const draftText = 'I would like to keep the library open later.';
const question = {
  id: '0x' + '1'.repeat(64),
  type: 'freeform',
  prompt: 'What would you change at the library?',
  options: [],
  tags: [],
  sessionSlug: 'demo-sh',
  sessionId: config.sessionId,
};
const packet = {
  version: 1,
  sessionSlug: config.slug,
  questionSetHash: createHash('sha256')
    .update(JSON.stringify(normalizePublicInterviewQuestions([question])))
    .digest('hex'),
  promptVersion: 'ce-interview-brief-v6',
  source: { platform: 'other', modelId: 'unknown', verification: 'self_reported' },
  responderContext: { summary: 'Library workshop' },
  responses: [
    {
      questionId: question.id,
      answer: 'Open on Saturday.',
      confidence: 0.7,
      evidence: 'A suggestion from the workshop.',
    },
  ],
};
const worker = new URL(config.corsWorkerUrl).origin;
const marker = 'only-a-simulated-provider-answer';
const session = '/session/demo-sh';
const engine = process.argv.includes('--webkit') ? webkit : chromium;
const browser = await engine.launch();
const cases = [
  'home-desktop', 'home-mobile', 'review', 'mobile', 'list', 'blocked', 'desktop', 'denied', 'setup', 'setup-return',
];
try {
  for (const test of cases) {
    const home = test.startsWith('home-');
    const popup = test === 'desktop' || test === 'home-desktop';
    const mobile = ['home-mobile', 'review', 'mobile', 'list', 'denied', 'setup', 'setup-return'].includes(test);
    const context = await browser.newContext({
      serviceWorkers: 'block',
      viewport: { width: mobile ? 390 : 1200, height: 830 },
      hasTouch: mobile,
      isMobile: mobile,
      locale: 'en-US',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.name));
    page.setDefaultTimeout(15000);
    const editing = test.startsWith('setup');
    const start =
      site +
      (home ? '/' : editing ? '/new' : session) +
      (test === 'blocked' ? '?worker=' + encodeURIComponent(worker) : '') +
      (test === 'review' ? '#prefill=' + Buffer.from(JSON.stringify(packet)).toString('base64url') : '');
    const blocked = test === 'blocked' || editing;
    let fundingRequests = 0,
      popups = 0,
      driveCalls = 0,
      file = '',
      grant = '',
      leaked = false,
      writes = 0;
    context.on('page', () => {
      popups++;
    });
    await context.addInitScript(({ block, returning }) => {
      if (block) window.open = () => null;
      if (location.origin !== 'https://contextengine.sh') return;
      localStorage.setItem('ce_onboarding_complete', 'true');
      if (returning) {
        localStorage.setItem('ce:firstVisitRootAboutRedirectConsumed:v20260618b', 'true');
        localStorage.setItem('ce:primarySessionSlug', 'demo-sh');
        localStorage.setItem('ce:selectedSessionScope', 'all');
      }
    }, { block: blocked, returning: test === 'home-desktop' });
    await context.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        path = url.pathname;
      if (url.origin === site && path.includes('/loginTestFundsAutoSendController-')) {
        fundingRequests++;
        return route.abort('aborted');
      }
      const cors = {
        'access-control-allow-origin': site,
        'access-control-allow-credentials': 'true',
        'access-control-allow-headers': req.headers()['access-control-request-headers'] || 'content-type,authorization',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
      };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (url.origin === 'https://accounts.google.com') {
        grant = url.href;
        const state = url.searchParams.get('state');
        const reply = new URLSearchParams(
          test === 'denied' ? { state, error: 'access_denied' } : { state, access_token: marker, scope: folder },
        );
        const target = new URL('/oauth/google-callback.html', site);
        target.hash = reply.toString();
        return route.fulfill({
          contentType: 'text/html',
          body: '<a href="' + target.href + '">Simulated permission step</a>',
        });
      }
      if (url.origin === 'https://www.googleapis.com') {
        driveCalls++;
        if (req.headers().authorization !== 'Bearer ' + marker) return route.abort();
        if (path === '/drive/v3/about')
          return route.fulfill({ headers: cors, json: { user: { emailAddress: '[redacted-email]' } } });
        if (path === '/drive/v3/files')
          return route.fulfill({
            headers: cors,
            json: { files: file ? [{ id: 'example-file', createdTime: '1' }] : [] },
          });
        if (path === '/upload/drive/v3/files' && req.method() === 'POST') {
          file = req.postData().split('\r\n\r\n').at(-1).split('\r\n--')[0];
          return route.fulfill({ headers: cors, json: { id: 'example-file' } });
        }
        if (path === '/drive/v3/files/example-file') return route.fulfill({ headers: cors, body: file });
        return route.abort();
      }
      if ([url.href, JSON.stringify(req.headers()), req.postData() || ''].some((s) => s.includes(marker)))
        leaked = true;
      if (url.origin === worker) {
        if (['/storage/upload', '/storage/write', '/storage/write-batch'].includes(path)) writes++;
        if (path === '/storage/list')
          return route.fulfill({
            headers: cors,
            json: {
              items:
                url.searchParams.get('resource') === 'questions'
                  ? [{ storageRef: { backend: 'cloudflare', id: question.id, resource: 'questions' } }]
                  : [],
              listComplete: true,
              cursor: null,
            },
          });
        if (path === '/storage/read' && url.searchParams.get('id') === question.id)
          return route.fulfill({ headers: cors, json: question });
        if (path === '/resource-presence')
          return route.fulfill({
            headers: cors,
            json: { resources: { ai: false, arweave: false, rpc: false, txGas: false } },
          });
        if (path === '/session-config')
          return route.fulfill({
            headers: cors,
            json: {
              ok: true,
              sessionSlug: config.slug,
              config: home ? { ...config, googleSignInEnabled: false } : config,
            },
          });
        if (path === '/capabilities')
          return route.fulfill({
            headers: cors,
            json: {
              ok: true,
              type: 'ce_worker_capabilities',
              version: 1,
              apiVersion: 1,
              features: ['google_sign_in_switch_v1'],
            },
          });
        return route.fulfill({ status: 404, headers: cors, json: { error: 'Feature unavailable in fixture' } });
      }
      if (url.origin !== site || req.method() !== 'GET') return route.abort();
      if ([session, session + '/questions', '/new', '/session/new', '/', '/about'].includes(path))
        return route.fulfill({ headers, path: new URL('index.html', build).pathname });
      if (
        path === '/oauth/google-callback.html' ||
        /^\/(?:assets\/)?[\w.-]+\.(js|css|svg|woff2?|ttf|png|ico|json)$/.test(path)
      ) {
        const asset = new URL(path.slice(1), build);
        if (asset.href.startsWith(build.href))
          return route.fulfill({ headers, path: asset.pathname }).catch(() => route.abort());
      }
      return route.abort();
    });
    try {
      await page.goto(start, { waitUntil: 'domcontentloaded' });
      const id = (key) => page.getByTestId(key);
      const more = async (section) => {
        const b = id('ce-setup-more-' + section);
        if ((await b.count()) && (await b.getAttribute('aria-expanded')) === 'false') await b.click();
      };
      if (editing) {
        await id('ce-wizard-session-name').fill('Local draft');
        await more('questions');
        await id('ce-setup-question-json-toggle').click();
        await id('ce-setup-question-json-input').fill(
          JSON.stringify([{ type: 'freeform', prompt: 'What would you change?' }]),
        );
        await id('ce-setup-question-json-add').click();
        await id('ce-setup-question').first().waitFor({ state: 'attached' });
        await more('groups');
        await id('ce-new-worker-group-add').click();
        await id('ce-new-worker-group-draft-label').fill('Library volunteers');
        await id('ce-new-worker-group-draft-join-mode').selectOption('group_password');
        await more('results');
        await id('ce-setup-results-visibility').selectOption('participant_aggregate');
        await id('ce-wizard-cloudflare-api-token').fill('synthetic-secret-for-test');
        await id('ce-wizard-secret-openai-key').fill('synthetic-secret-for-test');
      }
      const answer = test === 'list'
        ? page.locator('[class*="fullQuestionCard"]').getByRole('textbox').first()
        : id('ce-pile-active-question').getByRole('textbox').first();
      if (test === 'mobile') await answer.fill(draftText);
      if (test === 'list') {
        await id('ce-pile-active-question').waitFor();
        if (!(await id('ce-survey-view-all').isVisible()))
          await page.getByRole('button', { name: 'Question actions' }).click();
        await id('ce-survey-view-all').click();
        await answer.fill(draftText);
        await answer.blur();
        await id('ce-survey-submit').filter({ visible: true }).first().click();
      } else if (test === 'setup-return') {
        await id('ce-wizard-cloudflare-api-token').fill('');
        await id('ce-setup-sign-in-early').click();
      } else if (test === 'review') {
        const edit = page.getByRole('button', { name: 'Draft answer for ' + question.prompt });
        await edit.click();
        const field = page.getByRole('dialog').getByRole('textbox').first();
        assert.equal(await field.inputValue(), 'Open on Saturday.');
        await field.fill(draftText);
        await field.blur();
        await id('ce-session-interview-apply').click();
      } else await id('ce-account-login-button').click();
      const button = page.getByTestId('ce-google-signin-button');
      await button.waitFor();
      const loginPath = new URL(page.url()).pathname;
      if (home) {
        assert.equal(loginPath, mobile ? '/about' : '/');
        const selector = id('ce-prelogin-session-select');
        assert.equal(await selector.locator('option:checked').innerText(), 'ALL');
        await page.evaluate(() => document.fonts.ready);
        await inspectSessionSelectorLayout(selector, 'settings');
        assert.equal(await id('ce-session-identity-unavailable').count(), 0);
        assert(await id('ce-signin-method-passkey').isVisible());
        assert(await id('ce-login-file-open').isVisible());
      }
      assert.equal(fundingRequests, 0, 'Signed-out users should not load the test-network funding module');
      if (test === 'setup') {
        let warned = false;
        page.once('dialog', async (dialog) => {
          warned = dialog.type() === 'confirm' && dialog.message().includes('keys');
          await dialog.dismiss();
        });
        await button.click();
        assert(warned && !grant);
        await page.keyboard.press('Escape');
        assert.equal(await page.getByTestId('ce-wizard-session-name').inputValue(), 'Local draft');
      } else {
        if (editing) page.once('dialog', async (dialog) => dialog.accept());
        const incoming = popup ? page.waitForEvent('popup') : Promise.resolve(page);
        await button.click();
        const google = await incoming;
        await google.getByText('Simulated permission step').waitFor();
        const auth = new URL(grant);
        assert.equal(auth.searchParams.get('scope'), folder);
        assert.equal(auth.searchParams.get('redirect_uri'), site + '/oauth/google-callback.html');
        assert.equal(auth.searchParams.get('prompt'), 'select_account');
        const state = auth.searchParams.get('state');
        assert.match(state, popup ? /^[a-f0-9]{64}$/ : /^tab\.[a-f0-9]{64}$/);
        const proceed = google.getByRole('link', { name: 'Simulated permission step' });
        const callback = await proceed.getAttribute('href');
        await proceed.click({ noWaitAfter: true });
        if (test === 'denied') {
          await page.getByText('Google sign-in was stopped.').waitFor();
          assert(!new URL(page.url()).hash);
          assert.equal(driveCalls, 0);
          await page.getByRole('link', { name: 'Back to Context Engine' }).click();
          await page.getByTestId('ce-account-login-button').waitFor();
        } else {
          await page.getByTestId('ce-wallet-display').waitFor();
          assert(driveCalls >= 4 && file);
          assert((await page.getByTestId('ce-wallet-display').innerText()).includes('[redacted-email]'));
          assert.equal(context.pages().length, 1);
        }
        if (editing) {
          assert.equal(new URL(page.url()).pathname, '/session/new');
          assert.equal(await id('ce-wizard-session-name').inputValue(), 'Local draft');
          assert.equal(await id('ce-setup-sign-in-early').count(), 0);
          await more('results');
          assert.equal(await id('ce-setup-results-visibility').inputValue(), 'participant_aggregate');
          await more('questions');
          assert.equal(await id('ce-setup-question').count(), 1);
          await more('groups');
          assert.equal(await id('ce-new-worker-group-draft-label').inputValue(), 'Library volunteers');
          assert.equal(await id('ce-new-worker-group-draft-join-mode').inputValue(), 'group_password');
          const drafts = await page.evaluate(
            () => JSON.parse(sessionStorage.getItem('ce:sessionWizardDraft:v1')).pendingWorkerGroupDrafts,
          );
          assert(!Object.keys(drafts[0]).some((key) => /password|inviteCode|secret/i.test(key)));
          assert.equal(await id('ce-wizard-cloudflare-api-token').inputValue(), '');
          assert.equal(await id('ce-wizard-secret-openai-key').inputValue(), '');
          assert(
            !(await page.evaluate(() =>
              JSON.stringify([localStorage, sessionStorage]).includes('synthetic-secret-for-test'),
            )),
          );
        } else if (test === 'list') {
          assert.equal(new URL(page.url()).pathname, session + '/questions');
          await id('ce-session-questions-full-header').waitFor();
        } else assert.equal(new URL(page.url()).pathname, home ? loginPath : session);
        if (test === 'blocked') assert.equal(new URL(page.url()).searchParams.get('worker'), worker);
        const stored = await page.evaluate(
          (m) =>
            JSON.stringify([localStorage, sessionStorage, location.href]).includes(m) ||
            !!sessionStorage.getItem('ce:googleTab:v1'),
          marker,
        );
        assert(!stored && !leaked);
        assert.equal(popups, popup ? 1 : 0);
        if (test === 'review') {
          // Submit resumes the review directly. This fixture deliberately
          // refuses /auth/nonce, so it must stop before writing any answer.
          await page.getByRole('button', { name: 'Retry saved answers' }).waitFor();
          assert.equal(await page.getByRole('button', { name: 'Continue it' }).count(), 0);
          assert(
            (await page.getByRole('button', { name: 'Draft answer for ' + question.prompt }).innerText()).includes(
              draftText,
            ),
          );
          assert(!page.url().includes('prefill='));
        }
        if (test === 'mobile' || test === 'list') {
          await answer.waitFor();
          await page.waitForFunction(
            (v) => Array.from(document.querySelectorAll('textarea')).some((el) => el.value === v),
            draftText,
            { timeout: 5000 },
          );
          assert.equal(await answer.inputValue(), draftText);
          if (test === 'list') {
            // The fixture refuses /auth/nonce. Only a resumed Submit should
            // reach the saved-answer check and offer a retry.
            await page.getByRole('alert').filter({ hasText: 'Try Submit again to retry' }).waitFor();
            assert(await id('ce-survey-submit').filter({ visible: true }).first().isEnabled());
            assert.equal(await answer.inputValue(), draftText);
          }
        }
        if (test === 'mobile') {
          // Let WebKit finish the new session's answer reads before deliberately navigating away to replay a used callback.
          await page.waitForLoadState('networkidle');
          const previous = driveCalls;
          await page.evaluate((url) => window.location.assign(url), callback);
          await page.getByRole('link', { name: 'Back to Context Engine' }).waitFor();
          assert.equal(driveCalls, previous);
          assert(!new URL(page.url()).hash);
        }
      }
      assert.equal(writes, 0);
      assert.deepEqual(errors, []);
      console.log('PASS', engine.name(), test);
    } catch (e) {
      console.log(
        'Stopped in',
        test,
        'at',
        new URL(page.url()).pathname,
        'popup count',
        popups,
        'simulated Drive calls',
        driveCalls,
      );
      throw e;
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium, webkit } from 'playwright';
import { createWorkerGroupPasswordKeys } from '../shared/workerGroupJoin.mjs';
import {
  SESSION_ID, WORKER_ORIGIN, assertNoHiddenFaults, assertNoSidewaysScroll, createJourneySession,
  createPasskey, ethers, openPersonContext, passkeyFixture,
} from './lib/session-journey-harness.mjs';

const baseUrl = new URL(process.env.BASE_URL || 'http://127.0.0.1:3000').origin;
assert(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseUrl).hostname), 'Use a local client');
const slug = 'library-workshop';
const groupId = 'library-volunteers';
const label = 'Library volunteers';
const background = 'The library is planning a new reading space.';
const prompt = 'How could we improve our library?';
const correction = 'How could we improve our local library?';
const registered = process.argv.includes('--directory');
// Intercepted by the harness. A directory record must name a workers.dev origin.
const workerOrigin = registered ? 'https://library.example.workers.dev' : WORKER_ORIGIN;

// A session with a question published before a group requirement was added.
const prepare = async (password) => {
  const session = createJourneySession({ baseUrl, slug, configure(config) {
    config.corsWorkerUrl = workerOrigin;
    config.sessionDirectory = registered ? 'link' : 'off';
    config.answerStore = 'coordinator-v1';
    config.sessionContext = { paragraphs: [background] };
    config.interviewModeEnabled = true;
    config.interviewMode = {
      enabled: true, researchEnabled: false, shareDraftChangesByDefault: false,
      openingMode: 'owner', openingPrompt: 'What brings you to the library?',
    };
    config.questionIds = 'random';
    config.groupCreationPolicy = 'admin_only';
    config.sessionModeProfile.results.visibility = 'participant_aggregate';
    config.sessionModeProfile.export = { scope: 'admin_raw' };
    config.workerAuthority.anonymousScopes = [];
    const gate = {
      gate: 'role_gate', encryption: 'none',
      accessConditions: { match: 'any', conditions: [{ kind: 'worker_role', role: 'admin' }, { kind: 'agent_grant_scope', scope: 'storage' }] },
    };
    config.sessionModeProfile.storage.payloadAccessControl = gate;
    config.storageProfile.payloadAccessControl = { ...gate, mode: 'worker_sbt_gate', enforcement: 'session_worker_sbt_gate', litRequired: false };
    return config;
  } });
  const original = await session.seedQuestion({ type: 'freeform', prompt, sessionConfig: { questionIds: 'random' } });
  await session.adminAction('groups/create', { group: { groupId, label, joinMode: 'group_password', listed: true } });
  const signer = await createWorkerGroupPasswordKeys(ethers).signerOf({ password, sessionId: SESSION_ID, groupId });
  await session.adminAction('groups/password/set', { groupId, signer });
  const { config } = await (await session.workerFetch(workerOrigin + '/session-config?slug=' + slug, { headers: { Origin: baseUrl, 'X-Session-Slug': slug } })).json();
  const accessConditions = { match: 'any', conditions: [{ kind: 'worker_role', role: 'admin' }, { kind: 'worker_group', groupIds: [groupId] }] };
  const gate = { ...config.sessionModeProfile.storage.payloadAccessControl, accessConditions };
  await session.adminAction('set-config', { config: {
    sessionModeProfile: { ...config.sessionModeProfile, storage: { ...config.sessionModeProfile.storage, payloadAccessControl: gate } },
    storageProfile: { ...config.storageProfile, payloadAccessControl: { ...config.storageProfile.payloadAccessControl, ...gate } },
  } });
  return { session, original };
};

// Keep test links out of the system clipboard, including browsers using the copy fallback.
const interceptCopy = () => {
  window.copied = [];
  document.execCommand = (command) => {
    if (command !== 'copy') return false;
    window.copied.push(document.activeElement.value);
    return true;
  };
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.copied.push(text); } } });
};

const uploadsBy = (person) => person.browserRequests.filter(r => r.path === '/storage/upload' && r.method === 'POST');

// Reading the group's context is independent of sharing older questions.
async function readInvitedContext({ page, browserRequests, documentLoads }) {
  const toggle = page.getByTestId('ce-demo-documents-toggle');
  await toggle.click();
  await page.getByTestId('ce-session-context').getByText(background, { exact: true }).waitFor();
  assert(await page.getByTestId('ce-account-login-button').isVisible());
  assert.equal(documentLoads(), 1, 'A password invite opens without restarting the page');
  assert.equal(browserRequests.filter(r => r.path === '/session-config' && r.method === 'GET').length, 2,
    'One session lookup and one Worker-verified invite lookup');
  assert(!browserRequests.some(r => r.path === '/groups/join' || r.path === '/auth/login'));
  await toggle.click();
}

// A kept review can predate the first edit. Sign in from Submit without
// clicking the button again, then check the saved response as that participant.
async function submitReview(session, person, invite, questionId) {
  const { page, wallet } = person;
  const room = new URL(invite);
  room.searchParams.set('mode', 'interview');
  await page.addInitScript(({ slug, questionId }) => {
    const draft = { questionId, answer: 'More books.', confidence: 0.9, evidence: 'More books.' };
    localStorage.setItem('ce:interview-review:v1:' + slug + ':browser', JSON.stringify({
      v: 1, owner: 'browser', savedAt: Date.now(),
      review: { drafts: [draft], selected: { [questionId]: true }, editedDrafts: {}, includeProvenance: false },
    }));
  }, { slug, questionId });
  await page.goto(room.href);
  await page.getByRole('button', { name: 'Continue it' }).click();
  const card = page.getByTestId('ce-session-interview-draft').first();
  await card.getByRole('button', { name: /Draft answer for/ }).click();
  const answer = 'More books for early readers.';
  const field = card.getByRole('textbox').first();
  await field.fill(answer);
  await field.blur();
  await page.getByTestId('ce-session-interview-apply').click();
  await page.getByTestId('ce-signin-methods').waitFor();
  assert.equal(uploadsBy(person).length, 0);
  await page.getByTestId('ce-signin-method-passkey').click();
  await page.getByTestId('ce-passkey-wallet-create').click();
  await page.getByRole('button', { name: /Responses submitted/i }).waitFor();
  assert.deepEqual(uploadsBy(person).map(r => r.status), [200]);
  const client = session.clientFor(wallet);
  const { items } = await client.listAll('responses', { mine: true });
  assert.equal(items.length, 1);
  const saved = await client.read(items[0].storageRef.id);
  assert.equal(saved.questionID, questionId);
  assert.equal(saved.answer.value, answer);
}

// A guest pastes a link before signing in. An existing admin signs in after following a link the Worker refused.
async function manualEntry(browser, viewport, refused) {
  const password = randomBytes(18).toString('hex');
  const { session } = await prepare(password);
  const link = new URL(session.sessionUrl);
  link.searchParams.set('joinGroup', groupId);
  link.hash = 'groupInvite=' + encodeURIComponent('gp:' + (refused ? 'retired-invite' : password));
  const fixture = passkeyFixture(refused ? 'admin' : 'manual');
  const { context, browserRequests } = await openPersonContext(browser, session, { fixture, viewport });
  try {
    const page = await context.newPage();
    const gate = page.getByTestId('ce-private-session-gate');
    const input = gate.getByRole('textbox', { name: 'Invite link', exact: true });
    await page.goto(refused ? link.href : session.sessionUrl);
    await gate.waitFor();
    assert.equal(await page.locator('footer a[href$="/privacy/"], footer a[href$="/terms/"]').count(), 0);
    if (refused) await gate.getByText(/This invite no longer works/).waitFor();
    else await input.fill(link.href);
    await gate.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.getByTestId('ce-signin-methods').waitFor();
    await createPasskey(page, fixture.wallet);
    if (!refused) {
      await input.waitFor();
      assert(await input.inputValue() === link.href, 'Keep the draft in this form until Open');
      assert(!browserRequests.some(r => r.path === '/groups/join'));
      const joined = page.waitForResponse(response =>
        new URL(response.url()).pathname === '/groups/join' && response.request().method() === 'POST');
      await gate.getByRole('button', { name: 'Open', exact: true }).click();
      assert.equal((await joined).status(), 200);
    }
    // Both the new member and the returning admin should see the original question.
    // Its card moves Context when it loads, so wait for it before tapping below.
    await page.getByText(prompt, { exact: true }).first().waitFor();
    await page.getByTestId('ce-demo-documents-toggle').click();
    await page.getByTestId('ce-session-context').getByText(background, { exact: true }).waitFor();
    assert(!page.url().includes(password));
    if (refused) assert(!browserRequests.some(r => r.path === '/groups/join'));
    assertNoHiddenFaults(session, browserRequests, 'Manual invite and sign-in');
  } finally {
    await context.close();
  }
}

// Keep a finger over Context while each of the two sections above it arrives.
async function openDuringLoad(page, href) {
  async function hold(pattern) {
    let release;
    const ready = new Promise(resolve => { release = resolve; });
    await page.route(pattern, async route => {
      await ready;
      await route.continue();
    });
    return { requested: page.waitForRequest(pattern), release };
  }
  const groups = await hold(/\/GroupsSection(?:-[^/]+\.js|\.tsx)(?:\?.*)?$/);
  const questions = await hold(/\/SurveyPage(?:-[^/]+\.js|\.tsx)(?:\?.*)?$/);
  try {
    await Promise.all([groups.requested, questions.requested, page.goto(href, { waitUntil: 'domcontentloaded' })]);
    const toggle = page.getByTestId('ce-demo-documents-toggle');
    await toggle.scrollIntoViewIfNeeded();
    const initialBox = await toggle.boundingBox();
    assert(initialBox);
    const check = async () => {
      const stillUnderFinger = await toggle.evaluate((button, { x, y, width, height }) =>
        button.contains(document.elementFromPoint(x + width / 2, y + height / 2)), initialBox);
      assert(stillUnderFinger, 'Context must remain clickable at the original tap point');
    };
    await check();
    groups.release();
    await page.getByTestId('ce-session-groups-toggle').waitFor();
    await check();
    return check;
  } finally {
    groups.release();
    questions.release();
  }
}

async function visit(browser, viewport) {
  const password = randomBytes(18).toString('hex');
  const { session, original } = await prepare(password);
  const errors = [];
  const requests = [];
  const lookups = [];
  const open = async (name) => {
    const fixture = passkeyFixture(name);
    const { context, browserRequests } = await openPersonContext(browser, session, { fixture, viewport });
    await context.route(baseUrl + '/session-directory/**', route => {
      const req = route.request();
      if (req.url() === baseUrl + '/session-directory/v1/listed') return route.fulfill({ json: [] });
      lookups.push({ name, method: req.method(), url: req.url(), referrer: req.headers().referer });
      return route.fulfill({ json: { worker: workerOrigin, sessionId: SESSION_ID } });
    });
    requests.push(browserRequests);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    let documentLoads = 0;
    page.on('domcontentloaded', () => { documentLoads += 1; });
    return { page, wallet: fixture.wallet, browserRequests, documentLoads: () => documentLoads };
  };
  const admin = await open('admin');
  const { page } = admin;
  await page.addInitScript(interceptCopy);
  const adminUrl = baseUrl + '/admin?sessionSlug=' + slug + '&sessionId=' + SESSION_ID + '&worker=' + encodeURIComponent(workerOrigin) + '&part=content&open=';
  await page.goto(adminUrl + 'questions');
  const gate = page.getByTestId('ce-private-session-gate');
  await gate.waitFor();
  await createPasskey(page, admin.wallet);
  const again = gate.getByRole('button', { name: 'Sign in', exact: true });
  const published = page.getByRole('button', { name: /^Published questions/ });
  await Promise.race([again.waitFor(), published.waitFor()]);
  if (await again.isVisible()) await again.click();
  await published.click();
  const list = page.getByTestId('ce-published-questions');
  const share = list.getByRole('checkbox', { name: 'Let invitees to ' + label + ' read existing questions (1)' });
  await share.waitFor();
  assert.equal(await list.getByRole('checkbox').count(), 1);
  assert.equal(await list.getByRole('button', { name: /Share questions/ }).count(), 0);
  await assertNoSidewaysScroll(page, 'Review questions');
  // A valid password does not change an older question's sign-in rule.
  const before = await open('before');
  const invite = new URL(baseUrl + '/session/' + slug);
  invite.searchParams.set('joinGroup', groupId);
  if (!registered) invite.searchParams.set('worker', workerOrigin);
  invite.hash = 'groupInvite=' + encodeURIComponent('gp:' + password);
  const listing = before.page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/storage/list' && url.searchParams.get('resource') === 'questions' && response.status() === 200;
  });
  if (registered) {
    // The directory invite must admit the guest even before the optional banner downloads.
    const banner = url => url.origin === baseUrl && /\/WorkerGroupAutoJoin(?:-[^/]+\.js|\.tsx)$/.test(url.pathname);
    await before.page.route(banner, async route => {
      await listing.catch(() => {});
      await route.continue();
    }, { times: 1 });
  }
  let checkContext;
  if (!registered && viewport.width < 768) checkContext = await openDuringLoad(before.page, invite.href);
  else await before.page.goto(invite.href);
  assert.equal((await (await listing).json()).items.length, 0);
  const notice = before.page.getByText(/Sign in to join the group and check again/);
  await notice.waitFor({ timeout: 6500 });
  await checkContext?.();
  const inset = await notice.evaluate((node) => {
    const text = document.createRange();
    text.selectNodeContents(node);
    const box = text.getBoundingClientRect();
    const card = node.parentElement.getBoundingClientRect();
    return Math.min(box.left - card.left, card.right - box.right);
  });
  assert(inset >= 12, 'The sign-in guidance should have space on both sides inside the card');
  assert.equal(await before.page.getByText(prompt, { exact: true }).count(), 0);
  await readInvitedContext(before);
  await assertNoSidewaysScroll(before.page, 'Invite before sharing');
  // Keep this tab's read proof to exercise a replacement link after the password changes.
  await before.page.goto('about:blank');
  const uploads = () => requests[0].filter(r => r.path === '/storage/upload' && r.status === 200).length;
  assert.equal(uploads(), 0);
  await share.check();
  await list.getByText('Questions shared with invitees.').waitFor();
  assert.equal(uploads(), 1);
  assert.equal(await list.getByText('History').count(), 0);
  await page.getByTestId('ce-admin-content-groups').click();
  // Fixture setup and the admin screen use the same sign-in allowance. If the
  // Worker asks for a minute, let the real panel finish its automatic retry.
  await page.getByRole('button', { name: 'Invite link for ' + label }).click({ timeout: 85000 });
  const field = page.getByLabel('Current group password');
  const copy = page.getByRole('button', { name: 'Copy invite link', exact: true });
  await field.fill('a-different-password');
  await copy.click();
  await page.getByText('Check the current group password.').waitFor();
  assert.equal(await page.evaluate(() => window.copied.length), 0);
  await field.fill(password);
  await assertNoSidewaysScroll(page, 'Copy group invite');
  await copy.click();
  await page.getByText('Copied', { exact: true }).waitFor();
  const link = new URL(await page.evaluate(() => window.copied[0]));
  assert(link.href === invite.href, 'The same invitation must work after sharing');
  assert.equal(link.origin, baseUrl);
  assert.equal(link.searchParams.get('joinGroup'), groupId);
  assert.equal(link.searchParams.get('worker'), registered ? null : workerOrigin);
  assert(!link.search.includes(password));
  assert(decodeURIComponent(link.hash) === '#groupInvite=gp:' + password);

  // A second copy uses this admin's encrypted browser copy, without a password reset.
  await page.getByRole('button', { name: 'Invite link for ' + label }).click();
  await page.waitForFunction(() => window.copied.length === 2, undefined, {timeout: 85000});
  assert(await page.evaluate(() => window.copied[0] === window.copied[1]));
  assert(!requests[0].some(r => r.path === '/admin/groups/password/set'));

  const visitor = await open('signed-out');
  await visitor.page.goto(session.sessionUrl);
  await visitor.page.getByTestId('ce-private-session-gate').waitFor();
  assert.equal(await visitor.page.getByText(prompt, { exact: true }).count(), 0);
  assert.equal(await visitor.page.getByTestId('ce-demo-documents-toggle').count(), 0);
  await visitor.page.context().close();
  // Open the copied link in a completely new profile with no remembered Worker.
  const member = await open('member');
  await member.page.goto(link.href);
  await member.page.getByText(prompt, { exact: true }).first().waitFor();
  await readInvitedContext(member);
  assert(!member.page.url().includes(password));
  if (registered) {
    assert(lookups.some(r => r.name === 'admin') && lookups.some(r => r.name === 'member'));
    assert(lookups.every(r => r.method === 'GET' && !r.referrer && r.url === baseUrl + '/session-directory/v1/sessions/' + slug));
  } else assert.equal(lookups.length, 0);
  const answer = 'A larger range of books.';
  const text = member.page.getByRole('textbox').first();
  await text.fill(answer);
  await member.page.getByTestId('ce-survey-submit').click();
  await member.page.getByTestId('ce-signin-methods').waitFor();
  assert.equal(uploadsBy(member).length, 0);
  await createPasskey(member.page, member.wallet);
  await member.page.getByTestId('ce-survey-submitted-indicator').first().waitFor();
  assert.deepEqual(uploadsBy(member).map(r => r.status), [200]);
  assert((await session.groupsOf(member.wallet)).includes(groupId));
  await submitReview(session, await open('interview'), link, original.id);

  await page.getByTestId('ce-admin-content-questions').click();
  if (await published.getAttribute('aria-expanded') !== 'true') await published.click();
  await list.getByRole('button', { name: 'Edit wording' }).click();
  await list.getByRole('textbox', { name: 'New wording' }).fill(correction);
  await list.getByRole('button', { name: 'Save wording' }).click();
  await list.getByText('Wording saved.').waitFor();
  await list.getByText('History').click();
  await list.getByText(prompt, { exact: true }).waitFor();
  const rows = (await session.clientFor(admin.wallet).listAll('questions')).items;
  assert.deepEqual(rows.map(row => row.metadata.resourceId), [original.id, original.id, original.id]);
  await member.page.reload();
  await member.page.getByText(correction, { exact: true }).first().waitFor();
  await member.page.waitForFunction(value => [...document.querySelectorAll('textarea')].some(el => el.value === value), answer);
  assert.equal(uploadsBy(member).length, 1);
  // A real password link to a different group does not unlock the question.
  const other = await open('visitor');
  const otherId = 'neighbourhood';
  const otherPassword = randomBytes(18).toString('hex');
  const signer = await createWorkerGroupPasswordKeys(ethers).signerOf({ password: otherPassword, sessionId: SESSION_ID, groupId: otherId });
  await session.adminAction('groups/create', { group: { groupId: otherId, label: 'Neighbourhood', joinMode: 'group_password', listed: true } });
  const saved = await session.adminAction('groups/password/set', { groupId: otherId, signer });
  assert.equal(saved.passwordSet, true);
  const otherLink = new URL(session.sessionUrl);
  otherLink.searchParams.set('joinGroup', otherId);
  otherLink.hash = 'groupInvite=' + encodeURIComponent('gp:' + otherPassword);
  await other.page.goto(otherLink.href);
  await other.page.getByTestId('ce-private-session-gate').waitFor();
  assert.equal(await other.page.getByTestId('ce-demo-documents-toggle').count(), 0);
  assert.equal(await other.page.getByText(correction, { exact: true }).count(), 0);
  assert.equal(await other.page.getByText(prompt, { exact: true }).count(), 0);
  // Replace an existing password through the same UI as a returning admin.
  // Earlier writes in this one-browser fixture share the sign-in allowance.
  await page.getByTestId('ce-admin-content-groups').click();
  await page.getByRole('button', { name: 'Password for ' + label }).click({ timeout: 85000 });
  const replacement = randomBytes(18).toString('hex');
  await page.getByLabel('New group password').fill(replacement);
  const change = page.getByRole('button', { name: 'New password', exact: true });
  const replace = async () => {
    page.once('dialog', dialog => dialog.accept());
    const nonce = page.waitForResponse(response => new URL(response.url()).pathname === '/auth/nonce' && response.request().method() === 'POST');
    await change.click();
    return (await nonce).status();
  };
  if (await replace() === 429) {
    assert(!requests[0].some(r => r.path === '/admin/groups/password/set'));
    await new Promise(resolve => setTimeout(resolve, 61000));
    assert.equal(await replace(), 200);
  }
  const reveal = page.getByTestId('ce-admin-worker-group-password-reveal');
  await reveal.getByRole('button', { name: 'Done' }).click({ timeout: 85000 });
  assert.equal(requests[0].filter(r => r.path === '/admin/groups/password/set' && r.status === 200).length, 1);
  await page.getByRole('button', { name: 'Invite link for ' + label }).click();
  await page.waitForFunction(() => window.copied.length === 3, undefined, { timeout: 85000 });
  const next = new URL(await page.evaluate(() => window.copied[2]));
  assert.equal(next.searchParams.get('worker'), registered ? null : workerOrigin);
  assert(decodeURIComponent(next.hash) === '#groupInvite=gp:' + replacement);
  const previousLoads = before.documentLoads();
  await before.page.goto(next.href);
  await before.page.getByText(correction, { exact: true }).first().waitFor();
  assert.equal(before.documentLoads(), previousLoads + 1, 'A new link replaces the old proof in place');
  assert(!before.page.url().includes(replacement));
  assert(!before.browserRequests.some(r => r.path === '/groups/join' || r.path === '/auth/login'));
  await before.page.context().close();
  assert((await session.groupsOf(member.wallet)).includes(groupId));
  assert.deepEqual(errors, []);
  assertNoHiddenFaults(session, requests.flat(), 'Group invite, submission and correction');
}

for (const [engine, viewport] of [[chromium, { width: 1280, height: 920 }], [webkit, { width: 390, height: 844 }]]) {
  const browser = await engine.launch();
  try {
    if (!registered) {
      await manualEntry(browser, viewport, false);
      await manualEntry(browser, viewport, true);
    }
    await visit(browser, viewport);
    console.log(engine.name() + ' passed: review, invite, submit, correct, reload and change password');
  } finally {
    await browser.close();
  }
}

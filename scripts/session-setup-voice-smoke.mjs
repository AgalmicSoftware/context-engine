// Talk it through on /new, from the Set up with AI dialog to a filled draft, against a local production build.
// OpenAI is answered here and the call's WebRTC and microphone are stand-ins, so nothing leaves the machine and no
// key is spent. Every request is recorded to prove the typed key goes to api.openai.com only, and never into
// storage, the address, an exported template or a share link.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { KEY, OPENAI, installCallStandIns, answerOpenAi } from './lib/setup-voice-fixtures.mjs';
import { chromium } from 'playwright';
import { installClientSecurityHeaders } from './lib/client-security-headers.js';

const baseUrl = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
assert(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseUrl).hostname), 'This smoke requires a local client');
const DRAFT_CACHE_KEY = 'ce:sessionWizardDraft:v1';
const draftOf = (page) =>
  page.evaluate((cacheKey) => JSON.parse(window.sessionStorage.getItem(cacheKey) || '{}')?.draft ?? null, DRAFT_CACHE_KEY);

const browser = await chromium.launch({ headless: true });
const requests = [];
let page;
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/Edmonton', reducedMotion: 'no-preference' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseUrl });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.abort());
  const violations = await installClientSecurityHeaders(context, baseUrl);
  await context.route(`${OPENAI}/**`, answerOpenAi(requests));
  context.on('request', (request) => {
    if (request.url().startsWith(OPENAI)) return;
    requests.push({ url: request.url(), method: request.method(), headers: request.headers(), body: request.postData() || '' });
  });
  await context.addInitScript((cacheKey) => {
    window.localStorage.setItem('ce_onboarding_complete', 'true');
    window.localStorage.removeItem(cacheKey);
    window.sessionStorage.clear();
  }, DRAFT_CACHE_KEY);
  await context.addInitScript(installCallStandIns);
  page = await context.newPage();
  const explicitStore = process.env.EXPLICIT_ANSWER_STORE === 'true';
  await page.goto(`${baseUrl}/new${explicitStore ? '?answerStore=coordinator-v1' : ''}`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('ce-wizard-session-name').waitFor({ timeout: 30000 });

  const ai = page.getByTestId('ce-setup-section-ai');
  const participantModel = ai.getByRole('combobox', { name: 'Interview voice model' });
  assert.equal(await participantModel.inputValue(), 'gpt-live-1.1');
  await participantModel.selectOption('gpt-live-1');
  assert.match(await page.getByTestId('ce-setup-summary-questions').innerText(), /Optional.*later/);

  // The dialog: the key, one check of it at OpenAI, then the call.
  await page.getByTestId('ce-setup-with-ai-open').click();
  const dialog = page.getByRole('dialog', { name: 'Set up with AI' });
  const start = dialog.getByRole('button', { name: 'Start talking' });
  assert.equal(await start.isDisabled(), true, 'A call waits for a key');
  const help = await dialog.locator('#ce-setup-ai-talk-about').innerText();
  assert.match(help, /OpenAI.*draft.*Create/i);
  assert.doesNotMatch(help, /\$|cost|minute|tokens?|prices?|gpt-/i);
  await dialog.getByLabel('OpenAI key', { exact: true }).fill(KEY);
  await dialog.getByRole('button', { name: 'Verify key' }).click();
  await dialog.getByText('Key verified. The call uses gpt-live-1.1.').waitFor({ timeout: 15000 });
  assert.equal(await start.isDisabled(), false, 'A verified key starts a call');
  await start.click();
  await dialog.waitFor({ state: 'hidden' });

  // The call connects straight to OpenAI's Live API and opens with the set-up brief.
  const panel = page.getByTestId('ce-setup-voice');
  await panel.waitFor({ timeout: 30000 });
  await page.waitForFunction(() => window.__voiceSmoke.channel?.readyState === 'open', null, { timeout: 15000 });
  await page.evaluate(() => window.__voiceSmoke.deliver({ type: 'session.started' }));
  await panel.getByText('Listening').waitFor({ timeout: 15000 });
  const waveform = panel.getByTestId('ce-setup-voice-waveform');
  await waveform.waitFor();
  await page.waitForFunction(() => {
    const canvas = document.querySelector('[data-testid="ce-setup-voice-waveform"] canvas');
    if (!canvas) return false;
    const pixels = new Uint32Array(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.buffer);
    return pixels.some((pixel) => pixel !== pixels[0]);
  }, null, { timeout: 15000 });
  const live = requests.find((request) => request.url === `${OPENAI}/v1/live/sessions` && request.method === 'POST');
  assert(live, 'The call is opened at OpenAI');
  const opened = JSON.parse(live.body);
  assert.match(opened.session.instructions, /^You help one person set up a Context Engine session/, 'The brief leads');
  assert.match(opened.session.instructions, /Open by asking what the session is for/, 'It asks the purpose first');
  assert.deepEqual(
    opened.session.delegation.responses.tools.map((tool) => tool.name),
    [
      'explain_setting', 'read_draft', 'set_fields', 'add_context_link', 'add_question', 'change_question',
      'set_end_time', 'set_context_file', 'set_encrypted_readers', 'set_agent_audiences', 'remove_group',
      'set_options', 'add_groups', 'change_group', 'confirm_changes', 'cancel_changes', 'remove_question',
    ],
    'The backend holds the draft tools',
  );
  for (const brief of [opened.session.instructions, opened.session.delegation.responses.instructions]) {
    assert.match(brief, /explanation.*read_draft.*do not edit/i);
    assert.match(brief, /questions are optional/i);
  }
  assert.equal(opened.transport.sdp, 'v=0\r\no=voice-smoke-offer\r\n', 'The browser sends its own offer');

  // Live streams punctuation and parts of words as separate events. The backend's tool calls fill in the page.
  await page.evaluate(() => {
    const { deliver } = window.__voiceSmoke;
    ['What', '’s', ' the', ' session', ' for', '?'].forEach((delta, index) =>
      deliver({ type: 'session.output_transcript.delta', event_id: 'a' + index, delta }),
    );
    ['Choos', 'ing', ' the library', '’s', ' hours', '.'].forEach((delta, index) =>
      deliver({ type: 'session.input_transcript.delta', event_id: 'u' + index, delta }),
    );
    const call = (id, name, args) => ({
      type: 'response.event',
      delegation_id: 'd1',
      event: {
        type: 'response.output_item.done',
        item: { type: 'function_call', call_id: id, name, arguments: JSON.stringify(args) },
      },
    });
    // As OpenAI's Live guide shows it: the target sits under delegation.
    deliver({ type: 'session.delegation.created', delegation: { id: 'd1', type: 'delegation', target: 'responses' } });
    deliver(call('c1', 'set_fields', { sessionName: 'Library hours', sessionInfo: 'When should the library open?' }));
    deliver(call('c2', 'add_question', { prompt: 'The library should open on Sundays.', type: 'binary' }));
    deliver(call('c3','add_question',{prompt:'Which addition would you prefer?',type:'multichoice',options:['Slide','Handlebars'],singleSelect:true}));
    deliver(call('c4','add_groups',{names:['Slide','Handlebars'],joinMode:'open'}));
    deliver(call('c5','set_end_time',{daysFromNow:7}));
    deliver(call('c6','set_options',{resultsVisibility:'public'}));
    deliver(call('c7','add_context_link',{label:'Hours', url:'https://example.org/library'}));
    deliver({ type: 'response.event', delegation_id: 'd1', event: { type: 'response.completed' } });
  });
  const toggle = panel.getByTestId('ce-setup-voice-transcript-toggle');
  const transcript = panel.getByRole('list', { name: 'Conversation' });
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await transcript.isVisible(), false, 'Live words stay collapsed until requested');
  await toggle.press('Enter');
  await transcript.getByText('What’s the session for?').waitFor({ timeout: 15000 });
  await transcript.getByText('Choosing the library’s hours.').waitFor();
  assert.equal(await transcript.getByRole('listitem').count(), 2, 'One row per speaker turn');
  await toggle.press('Space');
  await transcript.waitFor({ state: 'hidden' });
  const name = page.getByTestId('ce-wizard-session-name');
  await page.waitForFunction(() => document.querySelector('[data-testid="ce-wizard-session-name"]')?.value === 'Library hours');
  assert.equal(await page.getByTestId('ce-wizard-session-info').inputValue(), 'When should the library open?');
  await page.getByTestId('ce-setup-section-questions').getByText('Just changed').waitFor({ timeout: 15000 });
  await page.waitForFunction(
    (cacheKey) =>
      JSON.parse(window.sessionStorage.getItem(cacheKey) || '{}')?.draft?.questions?.some(
        (question) => question.prompt === 'The library should open on Sundays.',
      ),
    DRAFT_CACHE_KEY,
    { timeout: 15000 },
  );
  const pending = panel.getByTestId('ce-setup-voice-review');
  await pending.getByText(/Anyone can see all answers/).waitFor();
  await page.waitForFunction((key)=>JSON.parse(sessionStorage.getItem(key)||'{}').draft?.slug==='library-hours',DRAFT_CACHE_KEY);
  // Generating the link from the name must not invalidate the review.

  assert.equal(await page.getByTestId('ce-new-worker-group-draft').count(), 0);
  const resultsToggle=page.getByTestId('ce-setup-more-results');
  if(await resultsToggle.getAttribute('aria-expanded')==='false')await resultsToggle.click();
  assert.equal(await page.getByTestId('ce-setup-results-visibility').inputValue(), 'session_member_full');
  await page.evaluate(() => {
    const { deliver } = window.__voiceSmoke;
    // An intervening request for an explanation is not part of the next confirmation.
    deliver({type:'session.input_transcript.delta',event_id:'clarify',delta:'Who sees the results?'});
    deliver({type:'response.event', delegation_id:'clarification', event:{type:'response.output_item.done',
      item:{type:'function_call',call_id:'clarify',name:'explain_setting',arguments:JSON.stringify({topic:'results'})}}});
    deliver({type:'response.event',delegation_id:'clarification',event:{type:'response.completed'}});
    deliver({type:'session.output_transcript.delta',event_id:'reply',delta:'Everyone. Do you confirm?'});
    for (const [i,delta] of ['Confirm',' changes','.'].entries()) {
      deliver({type:'session.input_transcript.delta', event_id:'confirm-'+i,delta});
    }
    deliver({type:'response.event', delegation_id:'d2', event:{type:'response.output_item.done',
      item:{type:'function_call',call_id:'confirm',name:'confirm_changes',arguments:'{}'}}});
    deliver({type:'response.event',delegation_id:'d2',event:{type:'response.completed'}});
  });
  await pending.waitFor({state:'hidden'});
  const changes = panel.getByTestId('ce-setup-voice-changes');
  await changes.getByText('Name', {exact:true}).waitFor();
  await changes.getByText('Slide (Public URL), Handlebars (Public URL)').waitFor();
  assert.equal(await page.getByLabel('URL 1', { exact: true }).inputValue(), 'https://example.org/library');
  await changes.getByText('Anyone can see all answers').waitFor({ timeout: 7000 });
  assert.equal((await draftOf(page)).slug,'library-hours');
  await changes.getByText('End time').waitFor();
  assert.equal(await page.getByTestId('ce-new-worker-group-draft').count(), 2);
  assert.equal(await page.getByTestId('ce-setup-results-visibility').inputValue(), 'public_full_if_storage_public');
  assert.equal(await page.getByTestId('ce-setup-question').count(), 2);
  await page.getByTestId('ce-setup-question').nth(1).getByRole('heading', {name:'Which addition would you prefer?'}).waitFor();
  const end = await page.getByLabel('End time', {exact:true}).inputValue();
  const days = await page.evaluate((value) => {
    const local = new Date();
    local.setDate(local.getDate()+7);
    return Math.abs(new Date(value).getTime() - local.getTime());
  }, end);
  assert.ok(days < 61000, 'The end time on the page is one week from now in the browser zone');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => document.fonts.ready);
    const changeConnection = state => page.evaluate((next) => {
      const peer = window.__voiceSmoke.peer;
      peer.connectionState = next;
      peer.onconnectionstatechange();
    }, state);
    await changeConnection('disconnected');
    await panel.getByText('Connecting…', { exact: true }).waitFor({ timeout: 4000 });
    assert.equal(await panel.getByRole('button', { name: 'Hang up' }).isEnabled(), true);
    if (process.env.OUTPUT_DIR) await panel.screenshot({ path: `${process.env.OUTPUT_DIR}/voice-reconnecting-${width}.png` });
    await changeConnection('connected');
    await panel.getByText('Listening', { exact: true }).waitFor();
    await page.evaluate(() => window.__voiceSmoke.mute(true));
    await panel.getByText('Paused', { exact: true }).waitFor();
    if (process.env.OUTPUT_DIR) await panel.screenshot({ path: `${process.env.OUTPUT_DIR}/voice-paused-${width}.png` });
    await page.evaluate(() => window.__voiceSmoke.mute(false));
    await panel.getByText('Listening', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__voiceSmoke.offers), 1, 'A temporary mute keeps the same call');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      'Changed headings and controls must fit the viewport');
    const clipped = await page.getByTestId('ce-new-worker-group-draft').first().locator('select').evaluateAll((nodes) => {
      const context = document.createElement('canvas').getContext('2d');
      return nodes.filter((el) => {
        const css = getComputedStyle(el);
        context.font = css.font;
        const space = el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - 16;
        return context.measureText(el.selectedOptions[0].text).width > space;
      }).map((el) => el.selectedOptions[0].text);
    });
    assert.deepEqual(clipped, [], `Group choices must fit the control at ${width}px`);
  }
  await page.setViewportSize({width:1280,height:900});
  const replies = await page.evaluate(() => window.__voiceSmoke.channel.sent.map((message) => message.type));
  assert.deepEqual(
    replies,
    ['session.instructions.append', ...Array(7).fill('response.item.create'), 'response.create',
      'response.item.create', 'response.create', 'response.item.create', 'response.create'],
    'The page answers the initial calls, clarification and separate spoken confirmation',
  );

  // Ask about an option, then make several related access changes in one turn.
  // Reading help must not reconfigure anything. The whole proposal waits for review.
  const linkCheck = page.getByRole('checkbox', { name: 'Public link', exact: true });
  const hasRegistrar = await linkCheck.count() > 0;
  if (process.env.EXPECT_DIRECTORY === 'true') assert.ok(hasRegistrar, 'Test requires an enabled session directory');
  await page.evaluate((includeLink) => {
    const { deliver } = window.__voiceSmoke;
    const call = (id, name, args) => deliver({
      type: 'response.event', delegation_id: 'd3',
      event: { type: 'response.output_item.done',
        item: { type: 'function_call', call_id: id, name, arguments: JSON.stringify(args) } },
    });
    call('help', 'explain_setting', { topic: 'sessionAgent' });
    call('agent', 'set_options', { sessionAgentEnabled: true });
    call('who', 'set_agent_audiences', { audiences: [
      { answers: 'detailed', match: 'any', conditions: [{ groups: ['Slide'] }] },
      { answers: 'general', match: 'all', conditions: [{ scope: 'ai' }] },
    ] });
    if (includeLink) call('link', 'set_options', { publicLink: false });
    deliver({ type: 'response.event', delegation_id: 'd3', event: { type: 'response.completed' } });
  }, hasRegistrar);
  await pending.getByText(/Detailed.*Slide/).waitFor({ timeout: 6500 });
  await pending.getByText(/General.*Anyone signed in/).waitFor();
  assert.ok(!(await draftOf(page)).sessionAgent, 'The agent is off until approval');
  if (hasRegistrar) {
    await pending.getByText(/Public link.*Off/).waitFor();
    assert.equal(await linkCheck.isChecked(), true);
  }
  if (process.env.OUTPUT_DIR) {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 880 });
      await pending.screenshot({ path: process.env.OUTPUT_DIR + '/review-' + width + '.png' });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  await pending.getByRole('button', { name: 'Apply changes' }).click();
  await pending.waitFor({ state: 'hidden' });
  if (hasRegistrar) assert.equal(await linkCheck.isChecked(), false);
  await page.waitForFunction((key) =>
    JSON.parse(sessionStorage.getItem(key) || '{}').draft?.sessionAgent?.audiences?.length === 2,
    DRAFT_CACHE_KEY, { timeout: 6000 });
  const audiences = (await draftOf(page)).sessionAgent.audiences;
  assert.deepEqual(audiences.map(({ answers }) => answers), ['detailed', 'general']);
  assert.equal(audiences[0].who.conditions[0].kind, 'worker_group');
  assert.equal(audiences[0].who.conditions[0].groupIds.length, 1);

  // Hanging up keeps the filled form; nothing is created.
  await panel.getByRole('button', { name: 'Hang up' }).click();
  await panel.getByText('Call ended.', { exact: false }).waitFor();
  assert.equal(await waveform.count(), 0, 'The waveform stops with the call');
  assert.equal(await participantModel.inputValue(), 'gpt-live-1', 'The setup call preserves the participant model');
  assert.equal(await name.inputValue(), 'Library hours', 'The form keeps what the call filled in');
  assert.equal((await draftOf(page))?.sessionName, 'Library hours', 'The draft keeps it too');

  const more = page.getByTestId('ce-setup-more-participation');
  if (await more.getAttribute('aria-expanded') === 'false') await more.click();
  await page.getByRole('button', { name: 'Interview settings', exact: true }).click();
  const research = page.getByTestId('ce-wizard-interview-fidelity');
  const sharing = page.getByLabel('Share AI draft changes for research by default', { exact: true });
  assert.match(await research.innerText(), /Off/);
  assert.equal(await sharing.isVisible(), false);
  await research.press('Enter');
  const master = page.getByLabel('Enable AI draft research',{exact:true});
  assert.equal(await master.isChecked(),false);
  assert.equal(await sharing.count(),0);
  await master.check();
  await sharing.waitFor();
  assert.equal(await sharing.isChecked(), false, 'A new session leaves research sharing to each person');
  const results = page.getByTestId('ce-wizard-interview-fidelity-results');
  const minimum = page.getByTestId('ce-wizard-interview-fidelity-minimum');
  assert.equal(await minimum.count(), 0);
  await results.check();
  await minimum.waitFor();
  assert.equal(await sharing.isChecked(), false, 'Admin results cannot opt people into sharing');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => document.fonts.ready);
    const section = page.getByTestId('ce-setup-section-participation');
    assert.ok(await section.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      'The expanded interview choices must fit the screen');
    const clipped = await section.locator('select:visible').evaluateAll((selects) => {
      const ctx = document.createElement('canvas').getContext('2d');
      return selects.filter((el) => {
        const style = getComputedStyle(el);
        ctx.font = style.font;
        const arrow = style.appearance === 'none' ? 0 : 16;
        const space = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - arrow;
        return ctx.measureText(el.selectedOptions[0].text).width > space + 1;
      }).map((el) => el.selectedOptions[0].text);
    });
    assert.deepEqual(clipped, [], `Interview choices must fit the control at ${width}px`);
    if (process.env.OUTPUT_DIR) {
      await section.screenshot({ path: `${process.env.OUTPUT_DIR}/interviews-${width}.png` });
    }
  }
  await results.uncheck();
  await research.press('Space');
  await page.setViewportSize({ width: 1280, height: 900 });

  // Where the key went: only to OpenAI, never into storage, the address, a template or a link.
  const carriers = requests.filter((request) =>
    [request.url, JSON.stringify(request.headers), request.body].some((part) => part.includes(KEY)),
  );
  assert(carriers.length >= 2, 'The key was used for the check and the call');
  for (const request of carriers) {
    assert.equal(new URL(request.url).origin, OPENAI, `The key goes only to OpenAI, not ${request.url}`);
    assert.equal(request.url.includes(KEY), false, 'The key never travels in an address');
  }
  const stored = await page.evaluate(async () => {
    // Every IndexedDB store's records too, as text: the key would show in any of them.
    const records = [];
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const store of db.objectStoreNames) {
        const all = db.transaction(store).objectStore(store).getAll();
        records.push(await new Promise((resolve) => (all.onsuccess = () => resolve(all.result))));
      }
      db.close();
    }
    return JSON.stringify([
      Object.entries(window.localStorage),
      Object.entries(window.sessionStorage),
      document.cookie,
      records,
    ]);
  });
  assert.equal(stored.includes(KEY), false, 'The key never reaches browser storage or IndexedDB');
  assert.equal(page.url().includes(KEY), false, 'The key never reaches the address bar');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('ce-template-export').click()]);
  const exported = await readFile(await download.path(), 'utf8');
  assert.equal(JSON.parse(exported).sessionName, 'Library hours', 'Export carries what the call filled in');
  await page.getByTestId('ce-template-share').click();
  await page.getByText('Setup template link copied. It opens a new draft. It carries no keys or tokens.', { exact: true }).waitFor({ timeout: 15000 });
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(exported.includes(KEY) || link.includes(KEY), false, 'Templates and links carry no key');
  assert.equal(new URL(link).searchParams.get('answerStore'), explicitStore ? 'coordinator-v1' : null);
  const reopened = await context.newPage();
  await reopened.goto(link, {waitUntil:'domcontentloaded'});
  await reopened.getByTestId('ce-template-link-accept').click();
  const importToggle = reopened.getByTestId('ce-setup-question-json-toggle');
  await importToggle.press('Enter');
  assert.equal(await reopened.getByTestId('ce-setup-more-questions').getAttribute('aria-expanded'), 'false');
  await reopened.getByTestId('ce-setup-question-json-copy').click();
  await reopened.getByTestId('ce-setup-question-json-status').filter({ hasText: 'Copied to clipboard' }).waitFor();
  const formatting = await reopened.evaluate(() => navigator.clipboard.readText());
  assert.ok(formatting.includes('JSON array') && formatting.includes('freeform'));
  await reopened.getByTestId('ce-setup-question-json-input').fill('[{"prompt":"What else would help?","type":"freeform"}]');
  await reopened.getByTestId('ce-setup-question-json-add').click();
  const review = reopened.getByTestId('ce-setup-suggested-toggle');
  await review.waitFor();
  assert.equal(await reopened.getByTestId('ce-setup-question').count(), 3);
  await review.press('Space');
  assert.equal(await reopened.getByTestId('ce-setup-question').first().isVisible(), false);
  await review.press('Enter');
  await reopened.getByRole('button', {name:'Remove question 3'}).click();
  await reopened.getByTestId('ce-setup-question').nth(1).getByRole('heading',{name:'Which addition would you prefer?'}).waitFor();
  await reopened.getByTestId('ce-setup-more-participation').click();
  assert.equal(await reopened.getByLabel('End time',{exact:true}).inputValue(), end);
  await reopened.getByTestId('ce-setup-more-results').click();
  assert.equal(await reopened.getByTestId('ce-setup-results-visibility').inputValue(), 'public_full_if_storage_public');
  await reopened.close();
  assert.deepEqual(violations, [], 'The call breaks no content security rule');
  console.log(`Voice set-up smoke passed: ${requests.filter((r) => r.url.startsWith(OPENAI)).length} OpenAI requests, all stand-ins.`);
} catch (error) {
  // What the page showed and which OpenAI calls it made, to tell a page fault from a stand-in's.
  const panel = await page?.getByTestId('ce-setup-voice').innerText({ timeout: 1000 }).catch(() => '(no call panel)');
  console.error(`Call panel: ${panel}`);
  const standIns = await page
    ?.evaluate(() => {
      const { peer, channel, offers } = window.__voiceSmoke || {};
      return { offers, peer: peer?.connectionState ?? null, channel: channel?.readyState ?? null, sent: channel?.sent };
    })
    .catch(() => null);
  console.error(`Call stand-ins: ${JSON.stringify(standIns)}`);
  const openAiCalls = requests.filter((request) => request.url.startsWith(OPENAI));
  console.error(`OpenAI requests: ${openAiCalls.map((request) => `${request.method} ${request.url}`).join(', ') || 'none'}`);
  throw error;
} finally {
  await browser.close();
}

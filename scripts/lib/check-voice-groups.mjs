// Run the existing in-process Worker fixture with
// npm run ai:test-session:publish-smoke -- --voice-groups
import assert from 'node:assert/strict';
import { assertReadable } from '../civic-theme-overlay-smoke.mjs';
import { KEY, OPENAI, answerOpenAi, installCallStandIns } from './setup-voice-fixtures.mjs';

export async function checkVoiceGroups({
  admin,
  baseUrl,
  env,
  fixtureContext,
  adminFixture,
  login,
  workerOrigin,
  passkeyFixture,
}) {
  const context = await fixtureContext(adminFixture);
  await context.addInitScript(installCallStandIns);
  await context.addInitScript(() => {
    document.execCommand = (action) => {
      if (action !== 'copy') return false;
      window.copiedFixture = document.activeElement.value;
      return true;
    };
  });
  await context.route(OPENAI + '/**', answerOpenAi([]));
  const page = await context.newPage();
  // The fixture honours the five sign-ins per minute limit.
  page.setDefaultTimeout(90000);
  const field = (id) => page.getByTestId(id);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const listen = async () => {
    await page.waitForFunction(() => window.__voiceSmoke.channel?.readyState === 'open');
    await page.evaluate(() => window.__voiceSmoke.deliver({ type: 'session.started' }));
    await field('ce-setup-voice').getByText('Listening').waitFor();
  };
  let seq = 0;
  const tool = async (name, args, speech) => {
    const id = 'test-' + ++seq;
    await page.evaluate(
      ({ name, args, speech, id }) => {
        const { deliver } = window.__voiceSmoke;
        if (speech) deliver({ type: 'session.input_transcript.delta', event_id: id, delta: speech });
        deliver({
          type: 'response.event',
          event: {
            type: 'response.output_item.done',
            item: { type: 'function_call', call_id: id, name, arguments: JSON.stringify(args) },
          },
        });
        deliver({ type: 'response.event', event: { type: 'response.completed' } });
      },
      { name, args, speech, id },
    );
    const output = await page.waitForFunction(
      (callId) => window.__voiceSmoke.channel.sent.find((message) => message.item?.call_id === callId)?.item.output,
      id,
    );
    return JSON.parse(await output.jsonValue());
  };
  env.CE_WORKER_GROUPS_BOOTSTRAP = 'fresh-template-v2';
  env.DEFAULT_SESSION_SLUG = 'fictional-grove-lab';
  await page.goto(baseUrl + '/new', { waitUntil: 'domcontentloaded' });
  await field('ce-setup-with-ai-open').click();
  await page.getByRole('dialog').getByLabel('OpenAI key', { exact: true }).fill(KEY);
  await button('Verify key').click();
  await button('Start talking').click();
  await listen();
  const names = ['Cedar', 'Fern', 'Maple', 'Willow', 'Spruce'];
  assert.equal((await tool('add_groups', { names })).ok, false);
  assert.equal(await field('ce-new-worker-group-draft').count(), 0);
  for (const [i, joinMode] of ['open', 'one_use', 'group_password', 'admin_add', 'open'].entries()) {
    assert.equal((await tool('add_groups', { names: [names[i]], joinMode })).ok, true);
  }
  await button('Hang up').click();
  await field('ce-wizard-session-name').fill('Fictional Grove Lab');
  await field('ce-wizard-session-info').fill('Fictional workshop.');
  await field('ce-setup-more-hosting').click();
  const link = page.getByRole('checkbox', { name: 'Public link', exact: true });
  if (await link.isVisible()) await link.uncheck();
  await page
    .locator('label')
    .filter({ hasText: 'Allowed origins (comma or newline)' })
    .locator('..')
    .locator('textarea')
    .fill(baseUrl);
  await field('ce-wizard-worker-url').fill(workerOrigin);
  await login(page, admin);
  await field('ce-wizard-cloudflare-native-verify').click();
  await page
    .getByText(/Session Worker verified/i)
    .first()
    .waitFor();
  await field('ce-wizard-publish').click();
  await field('ce-group-voice-open').waitFor();
  const copy = button('Copy join link');
  await assertReadable(copy);
  await copy.press('Enter');
  assert(await page.evaluate(() => window.copiedFixture?.includes('/session/fictional-grove-lab')));
  await field('ce-group-voice-open').click();
  await field('ce-group-voice').getByLabel('OpenAI key').fill(KEY);
  await button('Start talking').click();
  await listen();
  assert.equal((await tool('read_groups', {})).groups.length, 5);
  const address = passkeyFixture('member').wallet.address;
  await field('ce-group-voice').getByLabel('Member address').fill(address);
  for (const group of ['Fern', 'Maple', 'Willow']) {
    const args = group === 'Fern' ? { group, count: 2 } : { group };
    if (group === 'Fern') {
      await tool('prepare_access', args);
      assert.equal((await tool('confirm_access', { group })).ok, false);
    }
    assert.equal((await tool('prepare_access', args)).saved, false);
    const result = await tool('confirm_access', { group }, 'Confirm ' + group + '.');
    assert.equal(result.saved, true);
    assert(!JSON.stringify(result).includes(address));
    if (group !== 'Willow') assert.match(result.nextStep, /Saved links/);
  }
  const replies = await page.evaluate(() => JSON.stringify(window.__voiceSmoke.channel.sent));
  await button('Hang up').click();
  const adminLink = new URL(await page.locator('a[href*="/admin?"]').last().getAttribute('href'), baseUrl);
  adminLink.searchParams.set('part', 'content');
  adminLink.searchParams.set('open', 'groups');
  await page.goto(adminLink.href, { waitUntil: 'domcontentloaded' });
  const panel = field('ce-admin-worker-groups');
  const card = (label) =>
    panel
      .locator('strong')
      .filter({ hasText: new RegExp('^' + label + '$') })
      .locator('..');
  await card('Fern')
    .getByText(/2 unused/)
    .waitFor();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await card('Willow').getByText('Members: 1', { exact: true }).waitFor();
  for (const name of ['Fern', 'Maple']) {
    const saved = card(name).getByTestId('ce-admin-saved-links');
    await saved.click();
    const copies = card(name).getByTestId('ce-admin-link-copies');
    await copies.locator('input').first().waitFor();
    const links = await copies.locator('input').evaluateAll((inputs) => inputs.map((el) => el.value));
    assert.equal(new Set(links).size, name === 'Fern' ? 2 : 1);
    for (const link of links) {
      const url = new URL(link);
      assert.equal(url.origin, baseUrl);
      assert(url.hash && !replies.includes(decodeURIComponent(url.hash.split('=')[1])));
    }
    await assertReadable(button('Copy link 1'));
    await button('Copy link 1').click();
    assert((await page.evaluate(() => window.copiedFixture)) === links[0]);
    await saved.click();
  }
  console.log('Group setup passed with simulated voice, signed Worker reads, reload and local copies.');
}

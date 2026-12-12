import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, webkit } from 'playwright';
import {
  KV_OPERATIONS_PER_REQUEST, PHONES, SESSION_ID,
  assertNoHiddenFaults, assertNoSidewaysScroll, buildResponseRecord, createJourneySession, createPasskey, ethers,
  maxAtOnce, openPersonContext, outage, passkeyFixture,
} from './lib/session-journey-harness.mjs';

// Results at the size of a salon: fifty people, forty statements, two thousand answers, stored through the
// real upload path and read by the built client from the real Session Worker code. The store keeps
// Cloudflare's limits and takes time per operation, and every request to the Worker takes time, so a read
// path that only works on an instant, limitless store fails here.

const baseUrl = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
assert(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseUrl).hostname), 'This journey requires a local client');
const outputDir = process.env.OUTPUT_DIR || 'artifacts/results-salon-journey-smoke';
const engines = { webkit, chromium };
const engineNames = (process.env.JOURNEY_ENGINES || 'webkit,chromium').split(',').map((name) => name.trim()).filter(Boolean);
for (const name of engineNames) assert.ok(engines[name], `Unknown browser engine: ${name}`);
await mkdir(outputDir, { recursive: true });
const startedAt = performance.now();

const PEOPLE = 50;
const STATEMENTS = 40;
const LIST_PAGE = 500;
const READ_BATCH = 100;
const votes = ['Agree', 'Disagree', 'Unsure'];
const voteOf = (person, statement) => votes[(person + statement) % votes.length];
// What Results must say for statement `number` (1-based), from the votes above.
const expectedLine = (number) => {
  const tally = { Agree: 0, Unsure: 0, Disagree: 0 };
  for (let person = 0; person < PEOPLE; person += 1) tally[voteOf(person, number - 1)] += 1;
  return `Agree: ${tally.Agree} / Unsure: ${tally.Unsure} / Disagree: ${tally.Disagree} / Responses: ${PEOPLE}`;
};
// The slowness of a real network and store, small enough to keep the run short.
const REQUEST_MS = 20;
const KV_MS = 5;

const seedSalon = async (slug) => {
  const session = createJourneySession({ baseUrl, slug });
  const questions = [];
  for (let number = 1; number <= STATEMENTS; number += 1) {
    questions.push(await session.seedQuestion({ type: 'binary', prompt: `Salon statement ${number}: this should be decided together.` }));
  }
  for (let person = 0; person < PEOPLE; person += 1) {
    const wallet = new ethers.Wallet(ethers.utils.id(`salon-person-${person}`));
    const client = session.clientFor(wallet);
    await Promise.all(questions.map(async (question, statement) => {
      const built = buildResponseRecord({
        question: question.record, value: voteOf(person, statement), responder: wallet.address,
        session: { sessionSlug: slug, sessionId: SESSION_ID },
      });
      assert.equal(built.ok, true, JSON.stringify(built));
      await client.upload({ resource: 'responses', data: built.record });
    }));
  }
  return session;
};

const tallyLine = /^Agree: \d+ \/ Unsure: \d+ \/ Disagree: \d+ \/ Responses: \d+$/;
// Every statement's line in the Report, by statement number.
const readReport = async (page) => {
  const block = page.getByTestId('ce-polis-all-questions');
  // The first rows can render while later batches are still arriving.
  await block.getByText(new RegExp(`Responses: ${PEOPLE}$`)).first().waitFor({ timeout: 90000 });
  await page.getByLabel('Refreshing report', { exact: true }).waitFor({ state: 'hidden', timeout: 90000 });
  for (let guard = 0; guard < STATEMENTS; guard += 1) {
    const more = block.getByRole('button', { name: /^View more/ });
    if (!(await more.count())) break;
    await more.first().click();
  }
  const lines = (await block.innerText()).split('\n').map((line) => line.trim()).filter(Boolean);
  const report = new Map();
  for (const [index, line] of lines.entries()) {
    const statement = line.match(/Salon statement (\d+):/);
    if (statement && tallyLine.test(lines[index + 1] || '')) report.set(Number(statement[1]), lines[index + 1]);
  }
  return report;
};
const assertReportCountsEveryAnswer = async (page, label) => {
  const report = await readReport(page);
  assert.equal(report.size, STATEMENTS, `${label}: the Report lists every statement`);
  for (let number = 1; number <= STATEMENTS; number += 1) {
    assert.equal(report.get(number), expectedLine(number), `${label}: statement ${number}`);
  }
};
// The page is still laying out when it first shows, and a tap aimed at the Results heading then can land beside
// it and open nothing. Tap until the heading says Results are open (its caret turns up), a few times at most; a
// heading that never opens them still fails here.
const openResults = async (page) => {
  const toggle = page.getByTestId('ce-session-results-toggle');
  const open = toggle.locator('svg[data-icon="caret-up"]');
  let taps = 0;
  while (taps < 4 && !(await open.count())) {
    await toggle.click();
    taps += 1;
    await open.waitFor({ timeout: 2000 }).catch(() => {});
  }
  await open.waitFor({ timeout: 2000 }).catch(() => assert.fail('The Results heading never opened Results'));
  if (taps > 1) console.log(`  note: the Results heading opened on tap ${taps}; the page was still laying out.`);
};
const openReport = async (page) => {
  await openResults(page);
  await page.getByRole('button', { name: 'Report', exact: true }).click();
};
const runSalon = async (engineName) => {
  const session = await seedSalon(`salon-${engineName}`);
  const seeded = session.requests.length;
  session.network.kvDelayMs = KV_MS;
  const browser = await engines[engineName].launch({ headless: true });
  let page;
  try {
    // 1. A member who has answered nothing opens Results on a phone.
    const member = passkeyFixture(`salon-member-${engineName}`);
    const opened = await openPersonContext(browser, session, {
      fixture: member, viewport: PHONES.iphone, contextOptions: { hasTouch: true }, onWorkerRequest: () => REQUEST_MS,
    });
    page = await opened.context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(session.sessionUrl, { waitUntil: 'domcontentloaded' });
    const signedInAt = performance.now();
    await createPasskey(page, member.wallet);
    await openReport(page);
    await assertReportCountsEveryAnswer(page, 'A member');
    const waited = Math.round(performance.now() - signedInAt);
    await assertNoSidewaysScroll(page, 'Results');
    assert.deepEqual(pageErrors, [], 'No page errors while Results loaded');

    // Listing uses larger pages than payload reads. Budget the two independently so
    // a second listing or a wave of retries before sign-in cannot hide in the read allowance.
    const pages = Math.ceil((PEOPLE * STATEMENTS) / LIST_PAGE);
    const reads = Math.ceil((PEOPLE * STATEMENTS) / READ_BATCH);
    const batches = opened.browserRequests.filter(({ path }) => path === '/storage/read-batch');
    const answerLists = opened.browserRequests.filter(({ path, search }) => path === '/storage/list' && search.includes('resource=responses'));
    assert.ok(batches.length <= reads + 4, `Results read its answers in ${batches.length} batches (at most ${reads + 4})`);
    assert.ok(answerLists.length <= pages + 5, `Results listed its answers in ${answerLists.length} pages (at most ${pages + 5})`);
    assertNoHiddenFaults(session, opened.browserRequests, 'A member\'s Results');
    // Reading must overlap: batches while later pages are still being listed, and items within a batch.
    assert.ok(maxAtOnce(batches) >= 2, `Batches overlap in the browser (most at once: ${maxAtOnce(batches)})`);
    const workerBatches = session.requests.slice(seeded).filter(({ path }) => path === '/storage/read-batch');
    // Every batch reads its answers side by side, or in one bulk get it then serves them from; one item at
    // a time fails either way. A batch that read fewer than four answers has nothing to overlap.
    const together = ({ kvAtOnce, kvBulkPayloads, kvPayloadSingles }) => kvBulkPayloads + kvPayloadSingles < 4 ||
      kvAtOnce >= 4 || (kvBulkPayloads >= 4 && kvPayloadSingles === 0);
    const answered = workerBatches.filter(({ status }) => status === 200);
    const apart = answered.filter((batch) => !together(batch));
    assert.ok(answered.length > 0 && !apart.length, `The Worker reads each batch's answers together (${apart.length} of ${answered.length} did not; ` +
      `first: ${JSON.stringify(apart[0] && { atOnce: apart[0].kvAtOnce, bulk: apart[0].kvBulkPayloads, single: apart[0].kvPayloadSingles })})`);
    const bulk = answered.filter(({ kvBulkPayloads, kvPayloadSingles }) => kvBulkPayloads >= 4 && kvPayloadSingles === 0).length;
    console.log(`[${engineName}] The Worker read ${answered.length} batches: ${bulk} in one bulk get, ${answered.length - bulk} side by side or under four answers.`);
    const mostOperations = Math.max(...session.requests.slice(seeded).map(({ kvOperations }) => kvOperations));
    assert.ok(mostOperations <= KV_OPERATIONS_PER_REQUEST, 'No Worker request passes Cloudflare\'s storage operation limit');
    console.log(`[${engineName}] A member's Results counted all ${PEOPLE * STATEMENTS} answers: ${answerLists.length} list pages, ${batches.length} batches, ${waited}ms from sign-in with ${REQUEST_MS}ms a request.`);
    await page.screenshot({ path: `${outputDir}/${engineName}-member-results.png` });
    await opened.context.close();

    // 2. One answer batch fails, and keeps failing. The page says so and offers Retry; it does not spin.
    const unlucky = passkeyFixture(`salon-unlucky-${engineName}`);
    const net = { failing: true, batches: 0 };
    const second = await openPersonContext(browser, session, {
      fixture: unlucky, viewport: PHONES.iphone, contextOptions: { hasTouch: true },
      onWorkerRequest: ({ url }) => {
        if (url.pathname === '/storage/read-batch') {
          net.batches += 1;
          if (net.failing && net.batches >= 5) return outage(session);
        }
        return REQUEST_MS;
      },
    });
    page = await second.context.newPage();
    await page.goto(session.sessionUrl, { waitUntil: 'domcontentloaded' });
    await createPasskey(page, unlucky.wallet);
    await openReport(page);
    // The first four batches can finish before or after the outage. Results
    // must either withhold the report or explicitly mark its rows incomplete.
    const failed = page.getByRole('alert').filter({ hasText: /Responses could not be loaded|Not all answers loaded/ });
    await failed.waitFor({ timeout: 60000 });
    const partial = await page.getByTestId('ce-polis-all-questions').isVisible();
    assert.match(await failed.innerText(), partial ? /Not all answers loaded/ : /Responses could not be loaded/);
    const retry = failed.getByRole('button', { name: 'Retry', exact: true });
    await retry.waitFor();
    assert.equal(await page.getByRole('button', { name: 'Retry', exact: true }).count(), 1, 'The page offers one Retry for the failed read');
    assert.equal(await page.getByText(/Your saved answers did not load/).count(), 0, 'The questions leave the failed read to Results');
    net.failing = false;
    await retry.click();
    await failed.waitFor({ state: 'hidden', timeout: 60000 });
    await assertReportCountsEveryAnswer(page, 'After Retry');
    assert.equal(await failed.count(), 0, 'The completed report no longer carries an outage message');
    assertNoHiddenFaults(session, second.browserRequests, 'Results through an outage');
    console.log(`[${engineName}] A failed answer read showed a message with Retry, and Retry loaded every answer.`);
    await second.context.close();

    // 3. A visitor who is not signed in is told to log in and is sent no answers.
    const third = await openPersonContext(browser, session, { viewport: PHONES.iphone, contextOptions: { hasTouch: true } });
    page = await third.context.newPage();
    await page.goto(session.sessionUrl, { waitUntil: 'domcontentloaded' });
    await openResults(page);
    await page.getByText(/Log in to see/).first().waitFor();
    assert.equal(await page.getByText(tallyLine).count(), 0, 'A visitor sees no tallies');
    // Requests still under way have no status yet; judge the ones that were answered.
    const refused = third.browserRequests.filter(({ path, search, status }) => status && path === '/storage/list' && search.includes('resource=responses'));
    assert.ok(refused.length > 0 && refused.every(({ status }) => status === 403), 'The Worker refuses a visitor the answer list');
    assertNoHiddenFaults(session, third.browserRequests, 'A visitor\'s Results');
    console.log(`[${engineName}] A signed-out visitor was asked to log in and was sent no answers.`);
  } catch (error) {
    if (page) await page.screenshot({ path: `${outputDir}/${engineName}-failure.png` }).catch(() => {});
    error.message = `[${engineName}] ${error.message}`;
    throw error;
  } finally {
    await browser.close();
  }
};

for (const engineName of engineNames) await runSalon(engineName);
console.log(`Salon-size Results journey passed in ${Math.round(performance.now() - startedAt)}ms (${engineNames.join(', ')}).`);

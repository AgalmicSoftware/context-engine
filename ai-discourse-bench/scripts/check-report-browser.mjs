#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { renderHtmlReport } from '../src/render-html.mjs';
import { buildResultsReport } from '../src/scoring.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, argv) => (
  value.startsWith('--') ? [...pairs, [value.slice(2), argv[index + 1]]] : pairs
), []));
const outDir = path.resolve(args['out-dir'] || '/tmp/ai-discourse-bench-browser');
await mkdir(outDir, { recursive: true });

const fixture = (disconnected = false) => {
  const models = ['mixed-a', 'mixed-b', 'mostly-unsure', 'all-unsure'];
  const questionIds = disconnected ? ['q1', 'q2', 'q3', 'q4'] : ['q1', 'q2'];
  const answers = {
    'mixed-a': ['Agree', 'Disagree'],
    'mixed-b': ['Agree', 'Disagree'],
    'mostly-unsure': [...Array(19).fill('Unsure'), 'Disagree'],
    'all-unsure': ['Unsure'],
  };
  return buildResultsReport({
    questionBank: { benchmarkId: 'browser-fixture', questions: questionIds.map((id) => ({ id, canonicalPrompt: `Observed answers and model means for ${id}.`, reversedPrompt: `Opposite statement for ${id}.`, topic: 'test-topic' })) },
    modelRoster: { models: models.map((id) => ({ id, label: id, model: id, provider: 'local', traits: { cohort: id.startsWith('mixed') ? 'mixed' : 'uncertain' } })) },
    runsFile: { repeats: 10, runs: models.flatMap((modelId, index) => (
      (disconnected ? questionIds.slice(index < 2 ? 0 : 2, index < 2 ? 2 : 4) : questionIds).flatMap((questionId) => answers[modelId].flatMap((normalizedAnswer) => (
        ['canonical', 'reversed'].map((polarity) => ({ modelId, questionId, polarity, normalizedAnswer }))
      )))
    )) },
  });
};

// Inspect the resolved colors so unrelated modal styles cannot silently turn
// a light-surface heading white while source-level CSS assertions still pass.
const renderedTextContrast = (element) => {
  const parse = (rgb) => rgb.match(/[\d.]+/g).map(Number);
  let surface = element;
  while (surface && parse(getComputedStyle(surface).backgroundColor)[3] === 0) surface = surface.parentElement;
  const background = parse(getComputedStyle(surface).backgroundColor);
  const foreground = parse(getComputedStyle(element).color);
  const alpha = foreground[3] ?? 1;
  const text = foreground.slice(0, 3).map((value, index) => value * alpha + background[index] * (1 - alpha));
  const luminance = (rgb) => rgb.slice(0, 3).map((value) => {
    const srgb = value / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  const levels = [luminance(text), luminance(background)].sort((a, b) => b - a);
  return (levels[0] + 0.05) / (levels[1] + 0.05);
};

const report = args.report ? JSON.parse(await readFile(path.resolve(args.report), 'utf8')) : fixture();
const reportPath = path.join(outDir, 'report.html');
await writeFile(reportPath, renderHtmlReport(report));
const browser = await chromium.launch({ headless: true });
const errors = [];
const checks = [];
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  // Font downloads are not needed for functional checks; do not depend on a
  // remote CDN becoming available before an offline artifact can be inspected.
  await page.route('https://**/*', (route) => route.abort());
  for (const [name, width, height] of [['desktop', 1280, 900], ['tablet', 653, 853], ['mobile', 390, 844], ['narrow-mobile', 320, 800]]) {
    await page.setViewportSize({ width, height });
    await page.goto(pathToFileURL(reportPath).href, { waitUntil: 'load' });
    const row = page.locator('#all-questions .questionListItem').first();
    await row.scrollIntoViewIfNeeded();
    const geometry = await page.locator('#all-questions').evaluate((section) => {
      const intersections = [];
      const outOfBounds = [];
      const tracks = [...section.querySelectorAll('[data-ce-model-stance-axis] .modelStanceTrack')];
      for (const track of tracks) {
        const bounds = track.parentElement.getBoundingClientRect();
        const markers = [...track.querySelectorAll('[data-ce-atlas-model-marker]')];
        markers.forEach((marker, index) => {
          const rect = marker.getBoundingClientRect();
          if (rect.left < bounds.left - 1 || rect.right > bounds.right + 1) outOfBounds.push(marker.dataset.ceAtlasModelMarker);
          markers.slice(index + 1).forEach((other) => {
            const otherRect = other.getBoundingClientRect();
            if (Math.min(rect.right, otherRect.right) > Math.max(rect.left, otherRect.left)
              && Math.min(rect.bottom, otherRect.bottom) > Math.max(rect.top, otherRect.top)) {
              intersections.push([marker.dataset.ceAtlasModelMarker, other.dataset.ceAtlasModelMarker]);
            }
          });
        });
      }
      return { tracks: tracks.length, intersections, outOfBounds, markersInHistogram: section.querySelectorAll('[data-ce-atlas-question-vote-bar] [data-ce-atlas-model-marker]').length };
    });
    assert.ok(geometry.tracks > 0);
    assert.deepEqual(geometry.intersections, [], `${name}: markers must not overlap`);
    assert.deepEqual(geometry.outOfBounds, [], `${name}: markers must fit their axis`);
    assert.equal(geometry.markersInHistogram, 0);
    const marker = row.locator('[data-ce-model-stance-tooltip]').first();
    await marker.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await marker.focus();
    const tooltip = page.locator('[data-ce-beeswarm-tooltip]');
    assert.equal(await tooltip.isVisible(), true, `${name}: focused marker tooltip; runtime errors: ${errors.join('; ')}`);
    assert.match(await tooltip.textContent(), /Mean stance.*Observed answers:/);
    await page.screenshot({ path: path.join(outDir, `${name}-stance-focus.png`) });
    await marker.blur();
    await page.mouse.move(0, 0);
    await marker.hover();
    await tooltip.waitFor({ state: 'visible' });
    assert.match(await tooltip.textContent(), /Mean stance.*Observed answers:/, `${name}: hovered marker tooltip`);
    await page.mouse.move(0, 0);
    const question = page.locator('[data-ce-beeswarm-point]').first();
    await question.scrollIntoViewIfNeeded();
    await question.hover();
    assert.equal(await tooltip.isVisible(), true);
    assert.match(await tooltip.textContent(), /Agree:.*Unsure:.*Disagree:/);
    await page.screenshot({ path: path.join(outDir, `${name}-beeswarm-hover.png`) });
    await row.getByText('Models by answer', { exact: true }).click();
    assert.ok(await row.locator('.questionAnswers[open]').count());
    await page.getByRole('button', { name: 'Wording', exact: true }).click();
    const wording = page.locator('#wording');
    const original = wording.locator('details[open]').first();
    await original.waitFor({ state: 'visible' });
    assert.ok(await wording.evaluate(el => el.scrollWidth <= el.clientWidth + 1), `${name}: wording pane fits`);
    if (report.participants.length > 1) {
      const [a, b] = report.participants;
      await wording.getByRole('combobox', { name: 'Model', exact: true }).selectOption(a.id);
      await wording.getByRole('combobox', { name: 'Compare with', exact: true }).selectOption(b.id);
      await wording.getByRole('combobox', { name: 'Sort by', exact: true }).selectOption('gap');
      const shared = new URL(page.url());
      const params = new URLSearchParams(shared.hash.split('?')[1]);
      assert.equal(params.get('left'), a.id);
      assert.equal(params.get('right'), b.id);
      assert.equal(params.get('sort'), 'gap');
      assert.equal(await original.locator('.wordingAnswer').count(), 2);
      await page.reload();
      await original.waitFor({ state: 'visible' });
      assert.equal(await wording.getByRole('combobox', { name: 'Compare with', exact: true }).inputValue(), b.id);
      assert.equal(await wording.getByRole('combobox', { name: 'Sort by', exact: true }).inputValue(), 'gap');
      await page.screenshot({ path: path.join(outDir, `${name}-wording.png`) });
      const second = wording.locator('details').nth(1);
      if (await second.count()) {
        await second.locator('summary').click();
        await second.locator('.wordingAnswer').first().waitFor({ state: 'visible' });
        await page.locator('[data-ce-open-raw-results]').click();
        await page.locator('#snapshot-json').getByRole('button', { name: 'Close', exact: true }).click();
        assert.equal(await wording.getByRole('combobox', { name: 'Compare with', exact: true }).inputValue(), b.id);
        assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('q'), await second.getAttribute('data-wording-number'));
      }
      await wording.getByRole('button', { name: 'Reset' }).click();
      assert.equal(await wording.getByRole('combobox', { name: 'Model', exact: true }).inputValue(), '');
    }
    await page.getByRole('button', { name: 'Risk Matrix', exact: true }).click();
    const diagonal = page.getByTestId('ce-risk-matrix-cell-safety-vs-safety');
    await diagonal.click();
    await page.getByTestId('ce-risk-matrix-modal').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    assert.equal(await diagonal.evaluate(el => document.activeElement === el), true);
    const grid = page.getByTestId('ce-risk-matrix-subgrid');
    assert.equal(await grid.getByRole('heading').innerText(), 'Safety x Safety');
    await grid.getByRole('button').first().click();
    await page.getByTestId('ce-risk-matrix-modal').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('[data-ce-report-view-mode="breakdown"]').click();
    const questionSelect = page.getByTestId('ce-breakdown-question-select');
    const options = await questionSelect.locator('option').evaluateAll((items) => items.map((option) => ({ value: option.value, text: option.textContent })));
    for (const option of [options[options.length - 1], options[0]]) {
      await questionSelect.selectOption(option.value);
      assert.equal(await page.getByTestId('demo-analysis-selected-question').innerText(), option.text);
    }
    await questionSelect.focus();
    const selectorBounds = await questionSelect.boundingBox();
    const panelBounds = await questionSelect.locator('..').boundingBox();
    assert.ok(selectorBounds && panelBounds && selectorBounds.x >= panelBounds.x && selectorBounds.x + selectorBounds.width <= Math.min(width, panelBounds.x + panelBounds.width), `${name}: question selector fits its panel and viewport`);
    await page.screenshot({ path: path.join(outDir, `${name}-breakdown-selector.png`) });
    await page.locator('[data-ce-open-raw-results]').click();
    const raw = page.locator('#snapshot-json');
    const rawGeometry = await raw.locator('.modalTitle').evaluate((title) => {
      const box = title.getBoundingClientRect();
      const header = title.closest('.modalHeader').getBoundingClientRect();
      const range = document.createRange(); range.selectNodeContents(title);
      const lines = [...range.getClientRects()];
      return { width: box.width, headerWidth: header.width, lines: lines.length,
        fits: lines.every((line) => line.left >= box.left - 1 && line.right <= box.right + 1) };
    });
    assert(rawGeometry.fits && rawGeometry.lines <= 2, `${name}: raw Results title wraps within two complete lines: ${JSON.stringify(rawGeometry)}`);
    assert(await raw.locator('.modalTitle').evaluate(renderedTextContrast) >= 4.5, `${name}: raw Results heading remains readable on its surface`);
    await raw.getByRole('button', { name: 'Export Data', exact: true }).click();
    const download = raw.getByRole('button', { name: 'Download Snapshot JSON', exact: true });
    for (const state of ['default', 'hover', 'focus']) {
      if (state === 'hover') await download.hover();
      if (state === 'focus') await download.focus();
      const contrast = await download.evaluate(renderedTextContrast);
      assert(contrast >= 4.5, `${name}: ${state} export label remains readable`);
    }
    await page.screenshot({ path: path.join(outDir, `${name}-raw-results.png`) });
    const panels = raw.locator('[data-json-panel]');
    assert.equal(await panels.count(), 4);
    for (const panel of await panels.all()) {
      const pre = panel.locator('pre');
      assert.equal(await pre.textContent(), '');
      await panel.locator('summary').click();
      await panel.locator('pre:not(:empty)').waitFor({ state: 'visible' });
      assert(await panel.evaluate(el => {
        const key = el.dataset.jsonPanel;
        const id = { report: 'report', raw: 'report', polis: 'polis-export', analysis: 'analysis-input' }[key];
        const payload = JSON.parse(document.getElementById('ce-ai-discourse-bench-' + id).textContent);
        const expected = key === 'raw' ? payload.rawMaterial || {} : payload;
        return el.querySelector('pre').textContent === JSON.stringify(expected, null, 2);
      }), `${name}: displayed JSON matches the embedded data`);
      await panel.locator('summary').click();
    }
    await raw.getByRole('button', { name: 'Close', exact: true }).click();
    checks.push({ viewport: name, width, ...geometry });
    await page.locator('[data-ce-report-view-mode="report"]').click();
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  // Return to a stable desktop layout after the last narrow-screen modal.
  await page.goto(pathToFileURL(reportPath).href, { waitUntil: 'load' });
  const participant = page.locator('[data-ce-graph-participant-point]').first();
  if (await participant.count()) {
    await participant.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await participant.focus();
    const tooltip = page.locator('[data-ce-beeswarm-tooltip]');
    await tooltip.waitFor({ state: 'visible' });
    assert.match(await tooltip.textContent(), /Opinion group:/);
    await page.screenshot({ path: path.join(outDir, 'desktop-participant-focus.png') });
    const count = page.locator('[data-ce-cluster-count-input]');
    await count.fill('2');
    await count.dispatchEvent('change');
    assert.match(await page.locator('[data-ce-opinion-group-status]').textContent(), /exploratory manual K-medoids/);
    await page.locator('summary[aria-label="Graph settings"]').click();
    await page.locator('[data-ce-cluster-auto]').click();
    assert.match(await page.locator('[data-ce-opinion-group-status]').textContent(), /exploratory automatically generated/);
  }
  const missingPath = path.join(outDir, 'missing-pairs.html');
  await writeFile(missingPath, renderHtmlReport(fixture(true)));
  await page.goto(pathToFileURL(missingPath).href, { waitUntil: 'load' });
  await page.locator('[data-ce-participant-embedding-unavailable]').scrollIntoViewIfNeeded();
  assert.equal(await page.locator('[data-ce-graph-participant-point]').count(), 0);
  assert.equal(await page.locator('[data-ce-cluster-count-input]').count(), 0);
  await page.screenshot({ path: path.join(outDir, 'desktop-missing-pairs.png') });

  const incomplete = fixture();
  delete incomplete.polisReport.responseDistributionVersion;
  delete incomplete.polisReport.byModelQuestion['mixed-a'].q1.counts;
  delete incomplete.polisReport.byModelQuestion['all-unsure'].q1.polarity.reversedNormalized;
  const incompletePath = path.join(outDir, 'incomplete-counts.html');
  await writeFile(incompletePath, renderHtmlReport(incomplete));
  await page.goto(`${pathToFileURL(incompletePath).href}#tag-test-topic`, { waitUntil: 'load' });
  assert.equal(await page.locator('[data-ce-tag-modal] [data-ce-observed-distribution-unavailable]').count(), 1);
  await page.screenshot({ path: path.join(outDir, 'desktop-incomplete-legacy-tag.png') });
  await page.goto(pathToFileURL(incompletePath).href, { waitUntil: 'load' });
  const unavailablePoint = page.locator('[data-ce-beeswarm-point][data-question-distribution-unavailable="true"]').first();
  await unavailablePoint.scrollIntoViewIfNeeded();
  await unavailablePoint.hover();
  const unavailableTooltip = page.locator('[data-ce-beeswarm-tooltip]');
  assert.match(await unavailableTooltip.textContent(), /Observed answer distribution unavailable/);
  assert.doesNotMatch(await unavailableTooltip.textContent(), /Agree:/);
  await page.screenshot({ path: path.join(outDir, 'desktop-incomplete-legacy-hover.png') });
  await page.goto(`${pathToFileURL(incompletePath).href}#wording?left=all-unsure&show=unsure&q=1`, { waitUntil: 'load' });
  const unpaired = page.locator('#wording [data-wording-number="1"]');
  await unpaired.waitFor({ state: 'visible', timeout: 5000 });
  assert.match(await unpaired.textContent(), /0\/1 paired/);
  assert.match(await unpaired.textContent(), /100\.0% Unsure/);
  if (args.app) {
    const { installClientSecurityHeaders } = await import('../../scripts/lib/client-security-headers.js');
    const violations = await installClientSecurityHeaders(page, args.app);
    const url = new URL('/benchmark', args.app);
    await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    const frame = page.getByTestId('ce-benchmark-report-frame').contentFrame();
    const jump = frame.locator('.wordingJump').first();
    await jump.waitFor({ state: 'visible', timeout: 60000 });
    await jump.click();
    const pane = frame.locator('#wording');
    const select = name => pane.getByRole('combobox', { name, exact: true });
    await select('Model').selectOption({ index: 1 });
    await select('Compare with').selectOption({ index: 2 });
    await select('Show').selectOption('conflict');
    await page.waitForURL(link => link.hash.includes('show=conflict'));
    const shared = new URL(page.url());
    assert.ok(shared.searchParams.get('report'));
    const expected = [await select('Model').inputValue(), await select('Compare with').inputValue()];
    shared.pathname = '/benchmarks';
    // Observe the selected text without modifying the system clipboard.
    await pane.evaluate(el => document.addEventListener('copy', event => {
      event.preventDefault();
      el.dataset.copied = document.activeElement.value;
    }, { once: true }));
    await pane.getByRole('button', { name: 'Copy comparison link' }).click();
    const copied = await pane.getAttribute('data-copied');
    assert.equal(copied, shared.href);
    await page.goto(copied, { waitUntil: 'domcontentloaded' });
    await pane.locator('.wordingConflict').first().waitFor({ state: 'visible', timeout: 30000 });
    assert.deepEqual([await select('Model').inputValue(), await select('Compare with').inputValue()], expected);
    assert.equal(await select('Show').inputValue(), 'conflict');
    assert.match(await pane.locator('[data-pair-stats]').innerText(), /similarity across 200 questions/);
    assert.equal(await pane.locator('.wordingEdition').innerText(), 'Development preview');
    await page.screenshot({ path: path.join(outDir, 'app-comparison.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await pane.getByRole('button', { name: 'Copy comparison link' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(outDir, 'app-comparison-mobile.png') });
    assert.deepEqual(violations.filter(event => event.disposition === 'enforce'), []);
  }
  assert.deepEqual(errors, [], 'report runtime errors');
  await writeFile(path.join(outDir, 'browser-checks.json'), `${JSON.stringify({ checks, runtimeErrors: errors, screenshots: outDir }, null, 2)}\n`);
  console.log(`Browser report checks passed at 1280px, 653px, 390px and 320px; evidence: ${outDir}`);
} finally {
  await browser.close();
}

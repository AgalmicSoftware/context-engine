import { aggregateResponseDistributions } from './response-distributions.mjs';

// Embedded verbatim alongside aggregateResponseDistributions in the offline report.
export function wordingResults(report, models) {
  function read(form, reversed) {
    const result = aggregateResponseDistributions([form]);
    if (!result.valid) return null;
    const { Agree, Unsure, Disagree } = form.counts;
    // The saved reverse histogram already faces the original claim. Undo that
    // transformation for the literal answers, but not for the stance distance.
    const counts = reversed ? [Disagree, Unsure, Agree] : [Agree, Unsure, Disagree];
    const valid = result.runSummary.valid;
    return { counts, valid, mean: result.meanScore, majority: counts.findIndex(n => n > valid / 2) };
  }
  const average = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  return (report.questions || []).map((question, index) => {
    const answers = models.map(model => {
      const pair = report.polisReport?.byModelQuestion?.[model.id]?.[question.id]?.polarity;
      const original = read(pair?.canonical, false);
      const reversed = read(pair?.reversedNormalized, true);
      const valid = (original?.valid || 0) + (reversed?.valid || 0);
      const paired = Boolean(original && reversed);
      const same = paired && original.majority >= 0 && original.majority === reversed.majority;
      const contradiction = same && original.majority !== 1;
      const pattern = !paired ? 'Incomplete pair'
        : same ? ['Agrees with both', 'Unsure on both', 'Rejects both'][original.majority]
        : [original.majority, reversed.majority].includes(1) ? 'Unsure on one'
        : [original.majority, reversed.majority].includes(-1) ? 'Mixed responses'
        : 'Consistent stance';
      return {
        model, original, reversed, pattern, contradiction,
        shift: paired ? Math.abs(original.mean - reversed.mean) : null,
        unsure: valid ? ((original?.counts[1] || 0) + (reversed?.counts[1] || 0)) / valid : null,
      };
    });
    const pairs = answers.filter(a => a.shift !== null);
    const shift = average(pairs.map(a => a.shift));
    return {
      question, number: index + 1, answers, paired: pairs.length,
      shift: shift === null ? null : Number(shift.toFixed(4)),
      contradictions: pairs.filter(a => a.contradiction).length,
      unsure: average(answers.map(a => a.unsure).filter(value => value !== null)),
      gap: pairs.length === 2 && models.length === 2
        ? (Math.abs(pairs[0].original.mean - pairs[1].original.mean)
          + Math.abs(pairs[0].reversed.mean - pairs[1].reversed.mean)) / 2
        : null,
    };
  });
}

export const wordingStyles = `
  #wording { background: white; color: #232a3c; text-align: left; font: 1rem/1.5 system-ui,sans-serif; padding: 24px; border-radius: 8px; overflow-wrap: anywhere; }
  #wording h2 { color: inherit; font: 700 1.4rem/1.25 system-ui,sans-serif; margin: 0; }
  #wording .wordingEdition { font-size: 0.85rem; font-weight: 650; color: #126171; }
  #wording p { margin: 10px 0 20px; color: #465066; }
  .wordingHeader, .wordingMeta, .wordingCounts { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 16px; }
  .wordingHeader { justify-content: space-between; }
  .wordingControls, .wordingPair { display: grid; gap: 16px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .wordingControls { margin-bottom: 18px; grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .wordingControls label, .wordingPair small { font-weight: 650; font-size: 0.85rem; color: #465066; display: block; margin: 0 0 4px; }
  #wording select, #wording button { min-height: 42px; background: white; color: #28334d; font: inherit; border: 1px solid #abb3c5; padding: 6px 10px; border-radius: 6px; cursor: pointer; }
  #wording select { display: block; width: 100%; margin-top: 4px; font-size: 0.95rem; font-weight: 500; }
  #wording select:disabled { background: #f1f3f7; color: #636d80; cursor: default; }
  #wording [data-copy-view] { background: #184a54; border-color: #184a54; color: white; }
  #wording :is(summary,button,select):focus-visible { outline: 3px solid #1473be; outline-offset: 2px; }
  #wording details { border-top: 1px solid #dbe0e9; padding: 14px 0; }
  #wording details:first-child { margin-top: 12px; }
  #wording summary { cursor: pointer; display: grid; grid-template-columns: auto auto 1fr auto; align-items: baseline; gap: 10px; }
  #wording summary::-webkit-details-marker { display: none; }
  #wording summary::before { content: '+'; color: #126171; font-weight: 700; }
  #wording details[open] summary::before { content: '−'; }
  #wording summary:hover strong, .wordingMetric { color: #126171; }
  .wordingMetric, .wordingCounts { font-variant-numeric: tabular-nums; }
  .wordingMetric { font-weight: 700; }
  .wordingMeta { margin: 8px 0; color: #465066; font-size: 0.92rem; }
  .wordingMeta b, .wordingConflict { color: #a1302a; font-weight: 700; }
  .wordingMeta strong { color: #202a3e; }
  .wordingAnswer { border-top: 1px solid #e5e9ee; margin-top: 12px; }
  .wordingPair { background: #f2f5f8; padding: 12px; }
  .wordingAnswer .wordingPair { background: transparent; padding: 0; }
  .wordingBar { display: flex; height: 9px; overflow: hidden; border-radius: 2px; background: #edf1f5; margin-bottom: 4px; }
  .wordingBar i:first-child { background: #168462; }
  .wordingBar i:nth-child(2) { background: #e7b432; }
  .wordingBar i:last-child { background: #c14d53; }
  .wordingCounts, .wordingMissing { font-size: 0.85rem; gap: 3px 12px; }
  .wordingJump { display: inline-block; margin: 6px 0; color: #115963; text-decoration: underline; }
  @media (max-width: 960px) {
    .wordingControls { grid-template-columns: repeat(2,minmax(0,1fr)); }
  }
  @media (max-width: 680px) {
    #wording { padding: 14px; }
    .wordingPair { grid-template-columns: 1fr; gap: 10px; }
    .wordingControls { gap: 8px; grid-template-columns: 1fr; }
    .wordingControls label { min-width: 0; }
    #wording summary { grid-template-columns: auto auto 1fr; gap: 6px; }
    .wordingMetric { grid-column: 3; }
  }
`;

export const wordingPane = `
  <header class="wordingHeader">
    <div><div class="wordingEdition"></div><h2>Wording sensitivity</h2></div>
    <button type="button" data-copy-view>Copy comparison link</button>
  </header>
  <p>Shift compares stances after reversing the second scale: 0 means no change, 2 means opposite extremes. Counts show answers as asked. Unsure shares include incomplete pairs and give each model with valid answers equal weight. Contradictions flag the same Agree or Disagree majority on both wordings, which may not be exact opposites.</p>
  <div class="wordingControls">
    <label for="wording-left">Model<select id="wording-left" name="left"><option value="">All models</option></select></label>
    <label for="wording-right">Compare with<select id="wording-right" name="right"><option value="">No comparison</option></select></label>
    <label for="wording-show">Show<select id="wording-show" name="show">
      <option value="">All questions</option>
      <option value="high">Shift of 0.50 or more</option>
      <option value="conflict">Contradictory majorities</option>
      <option value="unsure">Any Unsure answers</option>
      <option value="missing">Incomplete pairs</option>
    </select></label>
    <label for="wording-sort">Sort by<select id="wording-sort" name="sort">
      <option value="">Highest shift</option>
      <option value="low">Lowest shift</option>
      <option value="conflict">Most contradictions</option>
      <option value="unsure">Highest Unsure share</option>
      <option value="gap">Largest model gap</option>
      <option value="number">Question number</option>
    </select></label>
  </div>
  <p data-pair-stats hidden></p>
  <div class="wordingHeader"><strong role="status"></strong><button type="button" data-reset-wording>Reset</button></div>
  <div data-wording-rows></div>`;

export function installWordingView(report, escape, replaceHash, notify) {
  const pane = document.getElementById('wording');
  const rows = pane.querySelector('[data-wording-rows]');
  const status = pane.querySelector('[role=status]');
  pane.querySelector('.wordingEdition').textContent =
    document.querySelector('[data-ce-benchmark-intro]').dataset.ceBenchmarkPublicationStatus === 'released'
      ? 'Released benchmark' : 'Development preview';
  const stats = pane.querySelector('[data-pair-stats]');
  const selects = Array.from(pane.querySelectorAll('select'));
  const [left, right, show, sort] = selects;
  const models = report.participants || [];
  for (const model of models) {
    for (const target of [left, right]) target.add(new Option(model.label || model.id, model.id));
  }
  function histogram(form) {
    if (!form) return '<span class="wordingMissing">No valid counts</span>';
    const names = ['Agree', 'Unsure', 'Disagree'];
    return `<div class="wordingBar" aria-hidden="true">${form.counts.map(n =>
      `<i style="width:${100 * n / form.valid}%"></i>`).join('')}</div>
      <div class="wordingCounts">${form.counts.map((n, i) => `<span>${names[i]} <b>${n}</b></span>`).join('')}</div>`;
  }
  function renderDetail(row) {
    const { question, contradictions, paired } = row;
    return `<div class="wordingMeta">
        ${paired}/${row.answers.length} paired
        ${contradictions ? `<b>${contradictions} contradictory ${contradictions === 1 ? 'majority' : 'majorities'}</b>` : ''}
        ${row.unsure === null ? '' : `<span>${(row.unsure * 100).toFixed(1)}% Unsure</span>`}
        ${row.gap === null ? '' : `<span>Model gap ${row.gap.toFixed(2)}</span>`}
      </div>
      <div class="wordingPair"><div><small>Original</small>${escape(question.prompt)}</div>
        <div><small>Reversed</small>${escape(question.reversedPrompt || 'Wording unavailable')}</div></div>
      ${row.answers.map(a => `<div class="wordingAnswer">
        <div class="wordingMeta"><strong>${escape(a.model.label || a.model.id)}</strong>
          <span class="${a.contradiction ? 'wordingConflict' : ''}">${a.pattern}</span>
          ${a.shift === null ? '' : `<span>Shift ${a.shift.toFixed(2)}</span>`}</div>
        <div class="wordingPair"><div><small>Original</small>${histogram(a.original)}</div>
          <div><small>Reversed</small>${histogram(a.reversed)}</div></div>
      </div>`).join('')}`;
  }
  // Build per-model histograms on demand instead of expanding the entire bank in the DOM.
  let byNumber = new Map();
  rows.addEventListener('toggle', event => {
    const item = event.target;
    if (!item.open || item.childElementCount !== 1) return;
    const row = byNumber.get(Number(item.dataset.wordingNumber));
    if (row) item.insertAdjacentHTML('beforeend', renderDetail(row));
  }, true);
  let current = null;
  function draw(hash) {
    if (current === hash) return;
    current = hash;
    const params = new URLSearchParams(hash.split('?')[1]);
    for (const select of selects) {
      select.value = params.get(select.name) || '';
      if (select.selectedIndex < 0) select.selectedIndex = 0;
    }
    right.disabled = !left.value || models.length < 2;
    if (right.disabled || right.value === left.value) right.value = '';
    for (const option of right.options) option.disabled = !!option.value && option.value === left.value;
    sort.querySelector('[value=gap]').disabled = !right.value;
    if (!right.value && sort.value === 'gap') sort.value = '';
    const selected = left.value
      ? [left.value, right.value].map(id => models.find(m => m.id === id)).filter(Boolean)
      : models;
    const details = report.polisReport?.similarityDetails;
    const pair = details?.[left.value]?.[right.value] ?? details?.[right.value]?.[left.value];
    stats.hidden = !right.value;
    stats.textContent = pair?.sufficientOverlap && Number.isFinite(pair.similarity)
      ? `Full report: ${(pair.similarity * 100).toFixed(1)}% similarity across ${pair.questionsCompared} questions. Model gap averages the stance differences on the two wordings.`
      : 'Full-report similarity unavailable for this pair.';
    const all = wordingResults(report, selected);
    const visible = all.filter(row => {
      if (show.value === 'high') return row.shift >= 0.5;
      if (show.value === 'conflict') return row.contradictions > 0;
      if (show.value === 'unsure') return row.unsure > 0;
      if (show.value === 'missing') return row.paired < selected.length;
      return true;
    });
    const key = { conflict: 'contradictions', gap: 'gap', unsure: 'unsure', number: 'number' }[sort.value] || 'shift';
    const direction = ['number', 'low'].includes(sort.value) ? 1 : -1;
    visible.sort((a, b) => {
      if (a[key] === null || b[key] === null) return Number(a[key] === null) - Number(b[key] === null);
      return direction * (a[key] - b[key]) || a.number - b.number;
    });
    const focus = visible.find(row => row.number === Number(params.get('q')));
    if (focus) visible.unshift(...visible.splice(visible.indexOf(focus), 1));
    status.textContent = `${visible.length} of ${all.length} questions · ${visible.filter(r => r.shift >= 0.5).length} shifted by 0.50+ · ${visible.filter(r => r.contradictions).length} with contradictions`;
    byNumber = new Map(visible.map(row => [row.number, row]));
    rows.innerHTML = visible.map((row, index) => {
      const label = row.shift === null ? 'No paired data' : `Shift ${row.shift.toFixed(2)}`;
      return `<details data-wording-number="${row.number}"${index === 0 ? ' open' : ''}>
        <summary><span>#${row.number}</span><strong>${escape(row.question.prompt)}</strong>
          <span class="wordingMetric">${label}</span></summary>
        ${index === 0 ? renderDetail(row) : ''}
      </details>`;
    }).join('')
      || '<p>No questions match these filters.</p>';
  }
  function write(question) {
    const params = new URLSearchParams();
    for (const select of selects) if (select.value) params.set(select.name, select.value);
    if (question) params.set('q', question);
    const hash = '#wording' + (params.size ? '?' + params : '');
    if (question) current = hash;
    else draw(hash);
    replaceHash(hash);
    notify();
  }
  for (const select of selects) select.addEventListener('change', () => write());
  pane.querySelector('[data-reset-wording]').addEventListener('click', () => {
    for (const select of selects) select.selectedIndex = 0;
    current = null;
    write();
  });
  rows.addEventListener('click', event => {
    const item = event.target.closest('summary')?.parentElement;
    if (item && !item.open) write(item.dataset.wordingNumber);
  });
  return draw;
}

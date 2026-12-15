import { SESSION_TEMPLATE_FORMAT, SESSION_TEMPLATE_MAX_BYTES } from '@ce-shared/sessionTemplate.mjs';
import { canFitSuggestion, describeQuestionProblem, readQuestionJson } from './setupQuestionJson';

const free = { prompt: 'What would help?', type: 'freeform' };
const rating = { prompt: 'How useful?', type: 'rating', scale: { min: 1, max: 5, minLabel: 'Low', maxLabel: 'High' } };
const questions = [
  free,
  rating,
  { type: 'binary', prompt: 'This helps.', tags: ['review'] },
  { type: 'multichoice', prompt: 'Which route?', options: ['Walk', 'Ride'], singleSelect: true },
  { type: 'quadratic', prompt: 'Where to focus?', options: ['Access', 'Quality'], voiceCredits: 25 },
];
describe('readQuestionJson', () => {
  it.each([[questions], [{ questions }], [{ format: SESSION_TEMPLATE_FORMAT, questions }]])(
    'retains all portable fields and order',
    (input) => {
      expect(readQuestionJson(JSON.stringify(input), [])).toEqual({ ok: true, questions });
    },
  );
  it('accepts a whole JSON code fence', () => {
    expect(readQuestionJson('```json\n' + JSON.stringify([free]) + '\n```', [])).toEqual({
      ok: true,
      questions: [free],
    });
  });
  it('keeps paste atomic when the draft has an unfinished question or the fence repeats a key', () => {
    const fenced = '```json\n' + JSON.stringify([free]) + '\n```';
    expect(readQuestionJson(fenced, [{ ...free, prompt: '' }])).toEqual({
      ok: false,
      error: 'Check prompt in existing draft question 1.',
    });
    expect(readQuestionJson(fenced.replace('"type":', '"type":"binary","type":'), []).ok).toBe(false);
  });
  it.each([
    '[]',
    'bad',
    '{}',
    '{"questions":[]}',
    '{"questions":[{"prompt":"One","prompt":"Two","type":"binary"}]}',
    JSON.stringify({ questions, sessionName: 'Other' }),
    JSON.stringify({ format: 'other', questions }),
    JSON.stringify([free, { prompt: 'Unknown?', type: 'wrong' }]),
    JSON.stringify([free, { type: 'multichoice', prompt: 'Pick', options: ['One', 'one'] }]),
    JSON.stringify([{ ...free, unknownField: true }]),
    JSON.stringify([free, { ...free, prompt: ' WHAT WOULD HELP? ' }]),
    JSON.stringify([rating, { ...rating, scale: { ...rating.scale, max: 10 } }]),
    ' '.repeat(SESSION_TEMPLATE_MAX_BYTES) + '[]',
    JSON.stringify([{ ...free, prompt: 'A'.repeat(2001) }]),
    '[[[[[[',
  ])('rejects a bad batch without returning part of it', (input) => {
    expect(readQuestionJson(input, [])).toEqual({ ok: false, error: expect.any(String) });
  });
  it('permits paste, manual edits and suggestions past 200 while keeping duplicate checks', () => {
    const existing = Array.from({ length: 200 }, (_, i) => ({ ...free, prompt: 'Question ' + i }));
    expect(readQuestionJson(JSON.stringify([free]), existing)).toEqual({ ok: true, questions: [free] });
    expect(describeQuestionProblem([...existing, free])).toBe('');
    expect(canFitSuggestion(existing, free)).toBe(true);
    expect(readQuestionJson(JSON.stringify([free]), [...existing, free]).ok).toBe(false);
  });

  it('rejects an addition when only the combined draft exceeds its UTF-8 size budget', () => {
    const rows = Array.from({ length: 201 }, (_, i) => ({ ...free, prompt: i + '界'.repeat(500) }));
    const first = rows.slice(0, 150);
    const rest = JSON.stringify(rows.slice(150));
    expect(describeQuestionProblem(first)).toBe('');
    expect(readQuestionJson(rest, []).ok).toBe(true);
    expect(readQuestionJson(rest, first)).toEqual({ ok: false, error: 'Question JSON must fit within 256 KB.' });
    expect(canFitSuggestion(rows)).toBe(false);
  });

  it('counts bytes even when template checks discard a malformed cached row', () => {
    expect(canFitSuggestion([null, { ...free, prompt: '' }])).toBe(true);
    expect(canFitSuggestion([{ ...free, extra: '界'.repeat(90000) }])).toBe(false);
  });
});

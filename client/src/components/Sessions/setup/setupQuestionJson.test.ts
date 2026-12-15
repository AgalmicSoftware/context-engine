import { SESSION_TEMPLATE_FORMAT, SESSION_TEMPLATE_MAX_BYTES } from '@ce-shared/sessionTemplate.mjs';
import { readQuestionJson } from './setupQuestionJson';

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
  it('checks existing draft collisions and combined template limits', () => {
    expect(readQuestionJson(JSON.stringify([free]), [free]).ok).toBe(false);
    const existing = Array.from({ length: 200 }, (_, i) => ({ ...free, prompt: 'Question ' + i }));
    expect(readQuestionJson(JSON.stringify([free]), existing).ok).toBe(false);
  });
});

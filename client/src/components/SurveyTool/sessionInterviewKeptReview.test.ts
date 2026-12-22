import {
  SIGNED_OUT_REVIEW_MAX_AGE_MS,
  clearKeptReview,
  keptReviewOwner,
  readKeptReview,
  writeKeptReview,
  type KeptInterviewReview,
} from './sessionInterviewKeptReview';

const review = (overrides: Partial<KeptInterviewReview> = {}): KeptInterviewReview => ({
  packet: null,
  transcript: 'I said this.',
  mappedTranscript: 'I said this.',
  responderContext: '',
  drafts: [{ questionId: 'q1', answer: 'Agree' }],
  selected: { q1: true },
  removedDraftIds: {},
  editedDrafts: {},
  prefillDraftIds: [],
  suggestedQuestions: [],
  dismissedSuggestionPrompts: [],
  ownEvidenceIds: ['q1'],
  hidden: {},
  includeProvenance: true,
  researchSharingChoice: { contextToken: 'demo', included: false },
  includeResponderName: false,
  draftText: null,
  ...overrides,
});
const now = Date.UTC(2026, 10, 16);

beforeEach(() => window.localStorage.clear());

it('names the owner by the signed-in account, or this browser alone', () => {
  expect(keptReviewOwner('0xABC', true)).toBe('account:0xabc');
  expect(keptReviewOwner('0xABC', false)).toBe('browser');
  expect(keptReviewOwner('', true)).toBe('browser');
});

it('keeps one review per session and owner, and clears it', () => {
  writeKeptReview('Demo', 'account:0xabc', review(), now);
  expect(readKeptReview('demo', 'account:0xabc', now)).toEqual({
    owner: 'account:0xabc',
    since: now,
    review: review(),
  });
  expect(readKeptReview('demo', 'account:0xdef', now)).toBeNull();
  expect(readKeptReview('demo', 'browser', now)).toBeNull();
  expect(readKeptReview('other', 'account:0xabc', now)).toBeNull();
  clearKeptReview('demo', 'account:0xabc');
  expect(readKeptReview('demo', 'account:0xabc', now)).toBeNull();
});

it('keeps a signed-in review until submission or discard and expires a guest review after an hour', () => {
  writeKeptReview('demo', 'account:0xabc', review(), now);
  writeKeptReview('demo', 'browser', review(), now);
  const inSixMonths = now + 180 * 24 * SIGNED_OUT_REVIEW_MAX_AGE_MS;
  expect(readKeptReview('demo', 'browser', now + SIGNED_OUT_REVIEW_MAX_AGE_MS - 1)).not.toBeNull();
  expect(readKeptReview('demo', 'browser', now + SIGNED_OUT_REVIEW_MAX_AGE_MS)).toBeNull();
  expect(readKeptReview('demo', 'account:0xabc', inSixMonths)).toEqual({
    owner: 'account:0xabc',
    since: now,
    review: review(),
  });
  expect(readKeptReview('demo', 'account:0xdef', inSixMonths)).toBeNull();
  clearKeptReview('demo', 'account:0xabc');
  expect(window.localStorage.length).toBe(0);
});

it('never brings back an expired review saved under the old 24-hour policy', () => {
  const owner = 'account:0xabc';
  const key = 'ce:interview-review:v1:demo:account:0xabc';
  const day = 24 * SIGNED_OUT_REVIEW_MAX_AGE_MS;
  window.localStorage.setItem(key, JSON.stringify({ v: 1, owner, savedAt: now, review: review() }));
  expect(readKeptReview('demo', owner, now + day - 1)?.since).toBe(now);
  expect(readKeptReview('demo', owner, now + day)).toBeNull();
  expect(window.localStorage.getItem(key)).toBeNull();
});

it('ignores a kept review whose owner differs from its key, that holds nothing, or whose packet broke', () => {
  window.localStorage.setItem(
    'ce:interview-review:v1:demo:account:0xabc',
    JSON.stringify({ v: 1, owner: 'account:0xdef', savedAt: now, review: review() }),
  );
  expect(readKeptReview('demo', 'account:0xabc', now)).toBeNull();
  writeKeptReview('demo', 'browser', review({ drafts: [], transcript: ' ' }), now);
  expect(readKeptReview('demo', 'browser', now)).toBeNull();
  window.localStorage.setItem('ce:interview-review:v1:demo:browser', '{not json');
  expect(readKeptReview('demo', 'browser', now)).toBeNull();
  for (const packet of [
    { version: 1 },
    { version: 1, source: {}, responses: [] },
    { version: 1, source: { modelId: 'm' }, responses: 'x' },
    'packet',
  ]) {
    writeKeptReview('demo', 'browser', review({ packet: packet as never }), now);
    expect(readKeptReview('demo', 'browser', now)).toBeNull();
  }
  const packet = { version: 1, sessionSlug: 'demo', source: { modelId: 'm' } };
  writeKeptReview('demo', 'browser', review({ packet: packet as never }), now);
  expect(readKeptReview('demo', 'browser', now)?.review.packet).toEqual(packet);
});

it('reads back only well-formed parts of a review', () => {
  window.localStorage.setItem(
    'ce:interview-review:v1:demo:browser',
    JSON.stringify({
      v: 1,
      owner: 'browser',
      savedAt: now,
      review: {
        transcript: 'Words',
        drafts: [{ questionId: 'q1' }, { answer: 'x' }, 'bad'],
        prefillDraftIds: ['q2', 3],
        researchSharingChoice: { contextToken: 'demo', included: 'no' },
      },
    }),
  );
  expect(readKeptReview('demo', 'browser', now)?.review).toMatchObject({
    transcript: 'Words',
    drafts: [{ questionId: 'q1' }],
    prefillDraftIds: ['q2'],
    dismissedSuggestionPrompts: [],
    selected: {},
    packet: null,
    includeProvenance: true,
    researchSharingChoice: null,
    draftText: null,
  });
});

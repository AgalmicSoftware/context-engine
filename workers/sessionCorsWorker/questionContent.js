import { id as hashText } from 'ethers';
import { createQuestionIdDerivation, isLockedQuestion, isQuestionHash } from '../../shared/questions/questionId.mjs';

// In a session with random question ids (the questionIds setting), equal
// content no longer gives an equal id. A readable question's content hash is
// what tells a repeat, so the first question published with a hash claims it
// and a second one is refused. Sessions without the setting never come here.

const { questionContentHash } = createQuestionIdDerivation({ utils: { id: hashText } });

export const QUESTION_CONTENT_EXISTS = 'question_content_exists';
// `hidden`: the question that has it is one a session admin hid, so nobody can answer it.
export const questionContentExists = (questionId, hidden = false) => ({
  error: hidden
    ? 'A session admin hid a question with this content, so it cannot be added again.'
    : 'This session already has a question with this content.',
  reason: QUESTION_CONTENT_EXISTS,
  questionId,
  ...(hidden ? { hidden: true } : {}),
});

const refused = (error, reason = 'question_content_hash_invalid') => ({ ok: false, status: 400, error, reason });
/** A stored question uploaded again with other wording: it would have to be a new question. */
export const QUESTION_CONTENT_CHANGED = 'question_content_changed';
export const questionContentChanged = () =>
  refused('The content hash does not match this question as it was first published.', QUESTION_CONTENT_CHANGED);

// What an uploaded question's content hashes to: '' for a locked one, which
// carries no hash so its wording cannot be guessed from one. A `contentHash`
// in the payload is the hash of the question as first published: later
// versions keep it, so readers can tell a version that changed the wording.
export const checkQuestionContent = ({ question, resourceId, firstContentHash }) => {
  if (!isQuestionHash(resourceId)) return refused('In this session a question ID is 0x and 64 lowercase hex digits.');
  const supplied = question?.contentHash;
  if (isLockedQuestion(question)) {
    return supplied === undefined ? { ok: true, contentHash: '' } : refused('A locked question carries no content hash.');
  }
  let contentHash = '';
  try {
    contentHash = questionContentHash(question);
  } catch { /* content that cannot be hashed carries no hash */ }
  const expected = isQuestionHash(firstContentHash) ? firstContentHash : contentHash;
  if (supplied !== undefined && (!expected || supplied !== expected)) {
    return isQuestionHash(firstContentHash) ? questionContentChanged() : refused('The content hash does not match this question.');
  }
  return { ok: true, contentHash };
};

// The session's coordinator remembers the claims it just made. KV, where the
// lasting record is kept, can answer "not there" for up to a minute after a
// write, which is exactly when two people add the same question.
const RECENT_KEY = 'question-content-recent';
const RECENT_MS = 10 * 60_000;
const RECENT_MAX = 500;
export const recentQuestionContentClaims = (storage, now = Date.now) => ({
  async read(contentHash) {
    const entry = (await storage.get(RECENT_KEY))?.[contentHash];
    return Array.isArray(entry) && now() - entry[1] < RECENT_MS ? entry[0] : '';
  },
  // The content a question just claimed: its owner record, where that is kept, can be as late as the claim.
  async claimOf(questionId) {
    const found = Object.entries((await storage.get(RECENT_KEY)) || {})
      .find(([, entry]) => Array.isArray(entry) && entry[0] === questionId && now() - entry[1] < RECENT_MS);
    return found ? found[0] : '';
  },
  async write(contentHash, questionId) {
    const at = now();
    const kept = Object.entries((await storage.get(RECENT_KEY)) || {})
      .filter(([hash, entry]) => hash !== contentHash && Array.isArray(entry) && at - entry[1] < RECENT_MS)
      .slice(1 - RECENT_MAX);
    await storage.put(RECENT_KEY, Object.fromEntries([...kept, [contentHash, [questionId, at]]]));
  },
});

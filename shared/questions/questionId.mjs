// Canonical question ids, shared by browser, MCP, Session Worker and CE-CC
// consumers. A session keeps one of two kinds for its whole life:
// - Derived (every session without the setting below): the id is a hash of the
//   question's content. Ids are referenced on-chain and in storage, so every id
//   the legacy text encoding gives unambiguously stays byte-identical. Only
//   multichoice inputs that text cannot tell apart hash a versioned JSON
//   encoding instead.
// - Random (`questionIds: 'random'`, chosen when the session is made): the id
//   is 32 random bytes, fixed when the draft is first made, and that same hash
//   is kept beside it as `contentHash`, on questions whose wording is readable.
// Consumers pass their own ethers, so this module imports no packages.

/** The session setting. Only 'random' is a value; a session without it derives its ids. */
export const QUESTION_IDS_FIELD = 'questionIds';
export const QUESTION_IDS_RANDOM = 'random';
/** What a Session Worker lists when it keeps the setting and refuses a repeated question by content. */
export const QUESTION_IDS_FEATURE = 'question_ids_random_v1';
export const usesRandomQuestionIds = (config) => config?.[QUESTION_IDS_FIELD] === QUESTION_IDS_RANDOM;

const BYTES32_HEX = /^0x[0-9a-f]{64}$/;
/** A random id or a content hash as stored: `0x` and 64 lowercase hex digits. */
export const isQuestionHash = (value) => typeof value === 'string' && BYTES32_HEX.test(value);

/** A new question's id in a session with random ids, from the platform's cryptographic source. */
export const newQuestionId = (source = globalThis.crypto) => {
  if (typeof source?.getRandomValues !== 'function') throw new Error('Secure randomness is required to make a question ID.');
  const bytes = source.getRandomValues(new Uint8Array(32));
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
};

const isObj = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
/** A question whose wording only some people can read. It carries no content hash. */
export const isLockedQuestion = (question) =>
  !!question?.promptEncrypted || isObj(question?.encryption) ||
  (typeof question?.prompt === 'string' && question.prompt.trim() === '[encrypted]');

const validOptions = (options) => (Array.isArray(options) ? options.filter((o) => o && o.trim() !== '') : []);

const legacyPreimage = (type, prompt, options, singleSelect, voiceCredits) => {
  let preimage = `${type}:${(prompt || '').trim().toLowerCase()}`;
  const validOpts = validOptions(options);
  if (type === 'multichoice') {
    if (validOpts.length > 0)
      preimage += `:${validOpts
        .map((o) => o.trim())
        .join(',')
        .toLowerCase()}`;
    if (singleSelect) preimage += ':single';
  }
  if (type === 'quadratic') {
    preimage += `:${JSON.stringify(validOpts.map((option) => option.trim().toLowerCase()))}:${voiceCredits}`;
  }
  return preimage;
};

// Legacy multichoice text decodes uniquely only when there is an option, no
// option holds a delimiter, and a lone "single" option cannot pass for the
// single-select suffix. Prompts come first, so a ":" in them is harmless.
const legacyIsAmbiguous = (type, options, singleSelect) => {
  if (type !== 'multichoice') return false;
  const labels = validOptions(options).map((o) => o.trim().toLowerCase());
  return (
    labels.length === 0 ||
    labels.some((label) => label.includes(':') || label.includes(',')) ||
    (!singleSelect && labels.length === 1 && labels[0] === 'single')
  );
};

const v2Text = (text) => (text || '').trim().toLowerCase().normalize('NFC');

// Legacy text always starts "<type>:", so this JSON array cannot collide with
// it. singleSelect counts by truthiness, as the legacy suffix always has.
const v2Preimage = (type, prompt, options, singleSelect) =>
  JSON.stringify(['ce-question-id', 2, type, v2Text(prompt), validOptions(options).map(v2Text), !!singleSelect]);

export const createQuestionIdDerivation = (ethers) => {
  const { id: hash } = ethers.utils;

  const generateQuestionId = (type, prompt, options = [], singleSelect = false, voiceCredits = 99) =>
    hash(
      legacyIsAmbiguous(type, options, singleSelect)
        ? v2Preimage(type, prompt, options, singleSelect)
        : legacyPreimage(type, prompt, options, singleSelect, voiceCredits),
    );

  // Legacy ids already published for ambiguous content are genuine, so a
  // multichoice id matches its content under either encoding.
  const questionIdMatchesContent = (id, { type, prompt, options = [], singleSelect = false, voiceCredits = 99 } = {}) => {
    const wanted = String(id).toLowerCase();
    return (
      hash(legacyPreimage(type, prompt, options, singleSelect, voiceCredits)) === wanted ||
      (type === 'multichoice' && hash(v2Preimage(type, prompt, options, singleSelect)) === wanted)
    );
  };

  // What a derived id is, for a question of any session: equal content gives an
  // equal hash, whichever kind of id the question has.
  const questionContentHash = ({ type, prompt, options, singleSelect, oneSelectionOnly, voiceCredits } = {}) =>
    generateQuestionId(type, prompt, Array.isArray(options) ? options : [], !!(singleSelect || oneSelectionOnly), Number(voiceCredits ?? 99));

  // The id an authoring path gives a question: in a session with random ids the
  // draft's own, made once and kept through every edit; otherwise derived.
  const questionIdFor = (sessionConfig, question = {}) => {
    if (!usesRandomQuestionIds(sessionConfig)) return questionContentHash(question);
    const kept = typeof question.id === 'string' ? question.id.toLowerCase() : '';
    return isQuestionHash(kept) ? kept : newQuestionId();
  };

  // A question as its session stores it. With random ids a readable question
  // carries its content hash and a locked one never does; a session with
  // derived ids stores neither, as before.
  const withQuestionContentHash = (sessionConfig, question) => {
    const { contentHash: _dropped, ...rest } = question;
    return usesRandomQuestionIds(sessionConfig) && !isLockedQuestion(question)
      ? { ...rest, contentHash: questionContentHash(question) }
      : rest;
  };

  // Whether a stored version still says what its question first said: true or
  // false for a readable one, null for a locked one. In a session with random
  // ids a version with a content hash is checked against it; any other version,
  // and every version in a session with derived ids, against its id.
  const questionKeepsItsContent = (sessionConfig, id, question = {}) => {
    if (isLockedQuestion(question)) return null;
    const content = {
      type: question.type,
      prompt: question.prompt,
      options: Array.isArray(question.options) ? question.options : [],
      singleSelect: !!(question.singleSelect || question.oneSelectionOnly),
      voiceCredits: Number(question.voiceCredits ?? 99),
    };
    return usesRandomQuestionIds(sessionConfig) && isQuestionHash(question.contentHash)
      ? questionIdMatchesContent(question.contentHash, content)
      : questionIdMatchesContent(id, content);
  };

  return Object.freeze({
    generateQuestionId,
    questionIdMatchesContent,
    questionContentHash,
    questionIdFor,
    withQuestionContentHash,
    questionKeepsItsContent,
  });
};

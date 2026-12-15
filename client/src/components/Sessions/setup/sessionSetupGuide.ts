/** @file sessionSetupGuide.ts: what setting up a session covers, shared by the copied prompt and the voice call. */
// i18n-ignore-file: text for an AI model, which stays English

import { QUESTION_WRITING_RULES } from '../../../prompts/seedGenPrompt';

export const SETUP_QUESTION_RULES = `Preserve questions the person gives you. When drafting new questions, use the session’s question-generation instructions and these rules:
${QUESTION_WRITING_RULES}`;

/** The topics both setup routes walk through, in the page's order. */
export const SESSION_SETUP_TOPICS = [
  'the goal: what the session is for, who will take part, and what it should help decide;',
  'a short name and a description;',
  "context: facts, documents and links that people and the session's AI should read;",
  'the topics, and the questions with their types, including any I already have;',
  'groups: whether participants may create them, and the tags groups are offered;',
  'how people take part: on the web page, through their own AI, or in a voice interview;',
  'who should see the results;',
  'timing: when answers should stop, if ever.',
];

/** What each field a setup route may fill means, in a template's own terms. */
export const SESSION_SETUP_FIELD_NOTES = {
  sessionName: 'short name',
  sessionInfo: 'description shown on the session page',
  sessionEndsAt: 'when answers stop: a future ISO 8601 time with its UTC offset, e.g. 2026-12-01T18:00:00-05:00',
  questionsGenPrompt: 'the audience, goal and tone, for the AI that drafts more questions later',
  groupCreationPolicy: '"participants" or "admin_only" (who may create groups)',
  defaultGroupTags: 'comma-separated tags offered to groups, e.g. renters, owners',
  contextCardsEnabled:
    "true (the session's AI writes a short card for each file or link added as context, and images can be added; each card uses the session's AI key) or false (the default)",
  interviewModeEnabled:
    'true (people answer on the web page, in a voice interview, through their own AI, or by recording a group discussion) or false (the web page only)',
  analysisCardEnabled:
    "true (the default: each person's AI analysis comes with a picture card they can download and show on their page; each card uses the session's AI key) or false (no card)",
  openingMode: '"auto" or "owner"',
  openingPrompt: "the interviewer's first words, up to 1,200 characters; required when openingMode is owner",
  steeringPrompt: 'how the voice interviewer should behave, up to 3,000 characters',
} as const;

/** What each question type takes besides its prompt and tags. */
export const SESSION_SETUP_QUESTION_TYPES = {
  binary: 'a statement people agree or disagree with; nothing more.',
  freeform: 'an open question; nothing more.',
  rating: 'optionally "scale": {"min": 0, "max": 10, "minLabel": "text", "maxLabel": "text"}, with min below max.',
  multichoice:
    '"options": at least 2 distinct short options, and "singleSelect": true for one choice or false for several.',
  quadratic:
    '"options": at least 2 distinct options, and "voiceCredits": a whole number of at least 1 (default 99); each extra vote for one option costs more credits.',
} as const;

/** What no setup route ever asks for or writes. */
export const SESSION_SETUP_NO_SECRETS = 'API keys, tokens, passwords, wallet addresses, recovery keys';

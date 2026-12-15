export type QuestionIdContent = {
  type?: unknown;
  prompt?: unknown;
  options?: unknown;
  singleSelect?: unknown;
  voiceCredits?: unknown;
};
export const QUESTION_IDS_FIELD: 'questionIds';
export const QUESTION_IDS_RANDOM: 'random';
export const QUESTION_IDS_FEATURE: 'question_ids_random_v1';
export function usesRandomQuestionIds(config: unknown): boolean;
export function isQuestionHash(value: unknown): value is string;
export function newQuestionId(source?: { getRandomValues<T extends ArrayBufferView>(array: T): T }): string;
export function isLockedQuestion(question: unknown): boolean;
export type QuestionContent = QuestionIdContent & { id?: unknown; oneSelectionOnly?: unknown; contentHash?: unknown };
export function createQuestionIdDerivation(ethers: { utils: { id(text: string): string } }): Readonly<{
  generateQuestionId(
    type: unknown,
    prompt: unknown,
    options?: unknown,
    singleSelect?: unknown,
    voiceCredits?: unknown,
  ): string;
  questionIdMatchesContent(id: unknown, content?: QuestionIdContent): boolean;
  questionContentHash(question?: QuestionContent): string;
  questionIdFor(sessionConfig: unknown, question?: QuestionContent): string;
  withQuestionContentHash<T extends Record<string, unknown>>(sessionConfig: unknown, question: T): T & { contentHash?: string };
  questionKeepsItsContent(sessionConfig: unknown, id: unknown, question?: Record<string, unknown>): boolean | null;
}>;

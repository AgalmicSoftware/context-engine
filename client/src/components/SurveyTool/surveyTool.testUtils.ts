import type { SurveyQuestionsState } from './surveyQuestionsTypes';
import type { executeSurveyResponsePrefill } from './surveyToolHydrationController';
import type { ResponseSlice } from './surveyToolChangedFieldsController';
import type { ResponseFieldState } from './surveyToolResponseMutationController';
export type SurveyFieldFixture = ResponseFieldState;
export type SurveyResponseFixture = Omit<ResponseSlice, 'answers' | 'additionalComments'> & {
  answers: Record<string, ResponseFieldState>;
  additionalComments: Record<string, ResponseFieldState>;
};
export type SurveyStateFixture = Partial<SurveyQuestionsState>;
export type SurveyStateRef<State extends object = SurveyStateFixture> = { current: State };
export type SurveyStateUpdate = Parameters<
  NonNullable<NonNullable<Parameters<typeof executeSurveyResponsePrefill>[0]>['setState']>
>[0];
export {
  presentFixture,
  fixtureRecord,
  readCacheFixture,
  cacheFixtureObject,
  cacheFixtureArray,
} from './surveyQuestions.testUtils';

export const fixtureBoolean = (value: unknown): boolean => {
  if (typeof value !== 'boolean') throw new TypeError('Expected a boolean fixture');
  return value;
};
export const nullableRecordFixture = (value: unknown): Record<string, unknown> | null | undefined => {
  if (value == null) return value;
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected a record fixture');
  return value as Record<string, unknown>;
};

export const recordMapFixture = (value: Record<string, unknown>): Record<string, Record<string, unknown>> => {
  if (!Object.values(value).every((row) => row !== null && typeof row === 'object' && !Array.isArray(row))) {
    throw new TypeError('Expected fixture record rows');
  }
  return value as Record<string, Record<string, unknown>>;
};

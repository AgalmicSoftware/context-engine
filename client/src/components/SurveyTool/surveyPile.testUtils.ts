import type { startSessionRealtimeInterview } from '../../utilities/audio/realtimeInterviewClient';
import type { RealtimeInterviewSession } from '../../utilities/audio/realtimeInterviewClient';

type RealtimeSessionFixture = Omit<Partial<RealtimeInterviewSession>, 'mediaStream'> & {
  mediaStream?: Partial<MediaStream>;
};
// The existing session stubs provide the controls used by each scenario.
// Keep the same function and its real inputs while describing partial outputs.
export const realtimeInterviewFixture = (
  start: typeof startSessionRealtimeInterview,
): ((...args: Parameters<typeof startSessionRealtimeInterview>) => Promise<RealtimeSessionFixture>) => start;

export type PileQuestionFixture = Record<string, unknown> & { id: string; type?: string; prompt?: string };

export const optionalArrayFixture = (value: unknown): unknown[] | null | undefined => {
  if (value == null) return value;
  if (!Array.isArray(value)) throw new TypeError('Expected an array fixture');
  return value;
};

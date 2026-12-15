import { keepPendingSetupQuestions, readPendingSetupQuestions } from './setupPendingQuestions';

// The set-up page names a session by a UUID; its settlement names the same bytes as hex.
const session = { slug: 'team-day', sessionId: '123e4567-e89b-12d3-a456-426614174000' };
const questions = [{ prompt: 'Meet weekly?', type: 'binary' }];

describe('setupPendingQuestions', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('keeps the questions for the session they were drafted for', () => {
    expect(keepPendingSetupQuestions(session, questions)).toBe(true);
    expect(readPendingSetupQuestions(session)).toEqual(questions);
    expect(readPendingSetupQuestions({ slug: 'team-day', sessionId: '0x123E4567E89B12D3A456426614174000' })).toEqual(
      questions,
    );
  });

  it('gives another session nothing', () => {
    keepPendingSetupQuestions(session, questions);
    expect(readPendingSetupQuestions({ ...session, slug: 'other' })).toEqual([]);
    expect(readPendingSetupQuestions({ ...session, sessionId: `0x${'cd'.repeat(32)}` })).toEqual([]);
  });

  it('forgets them once none is left, and leaves another session’s alone', () => {
    keepPendingSetupQuestions(session, questions);
    keepPendingSetupQuestions({ ...session, slug: 'other' }, []);
    expect(readPendingSetupQuestions(session)).toEqual(questions);
    keepPendingSetupQuestions(session, []);
    expect(readPendingSetupQuestions(session)).toEqual([]);
  });

  it('keeps nothing without a session or a store', () => {
    expect(keepPendingSetupQuestions({ slug: '', sessionId: '' }, questions)).toBe(false);
    expect(keepPendingSetupQuestions(session, questions, null)).toBe(false);
    window.sessionStorage.setItem('ce:setup-pending-questions', 'not json');
    expect(readPendingSetupQuestions(session)).toEqual([]);
  });
});

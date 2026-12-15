import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';

import { createWorkerAuthRemoteError } from '../../../utilities/worker/workerAuthRemoteError';
import { keepPendingSetupQuestions, readPendingSetupQuestions } from '../setup/setupPendingQuestions';
import useSetupQuestionsAtCreate from './useSetupQuestionsAtCreate';

const created = { workerUrl: 'https://worker.example', slug: 'team-day', sessionId: `0x${'ab'.repeat(32)}` };
const sessionConfig = { slug: 'team-day', sessionId: created.sessionId, questionIds: 'random' };
const first = { prompt: 'Meet weekly?', type: 'binary' };
const second = { prompt: 'What should change?', type: 'freeform' };

type Options = Parameters<typeof useSetupQuestionsAtCreate>[0];
type Over = Partial<Options> & { initialQuestions?: unknown[] };

const setup = ({ initialQuestions = [first, second], ...over }: Over = {}) => {
  const publishQuestions = jest.fn<Promise<number>, Parameters<NonNullable<Options['publishQuestions']>>>(
    async ({ questions }) => questions.length,
  );
  const loadSessionConfig = jest.fn<
    Promise<Record<string, unknown>>,
    Parameters<NonNullable<Options['loadSessionConfig']>>
  >(async () => sessionConfig);
  const wait = jest.fn<Promise<void>, [number]>(async () => undefined);
  const hook = renderHook(
    (props: Over) => {
      const [questions, setQuestions] = useState<unknown[]>(initialQuestions);
      const publication = useSetupQuestionsAtCreate({
        created: null,
        sessionConfig: null,
        questions,
        readQuestions: () => questions,
        setQuestions: (update) => setQuestions((current) => update(current)),
        account: '0xabc',
        publishQuestions,
        loadSessionConfig,
        wait,
        ...props,
      });
      return { publication, questions };
    },
    { initialProps: over },
  );
  return { ...hook, publishQuestions, loadSessionConfig, wait };
};

describe('useSetupQuestionsAtCreate', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('adds the drafted questions to the session Create made and takes them out of the draft', async () => {
    const { result, publishQuestions, loadSessionConfig } = setup({ created });
    await act(() => result.current.publication.publish({ sessionConfig, sessionSlug: 'team-day' }));

    expect(publishQuestions).toHaveBeenCalledWith({
      questions: [first, second],
      sessionConfig,
      sessionSlug: 'team-day',
      account: '0xabc',
      provider: undefined,
    });
    // Create hands over the config it verified: nothing is fetched and no extra sign-in is spent on it.
    expect(loadSessionConfig).not.toHaveBeenCalled();
    expect(result.current.publication).toMatchObject({ phase: 'added', added: 2, error: '' });
    expect(result.current.questions).toEqual([]);
    expect(readPendingSetupQuestions(created)).toEqual([]);
  });

  it('keeps the questions when the upload fails, and adds them on a second try', async () => {
    const { result, publishQuestions } = setup({ created, sessionConfig });
    publishQuestions.mockRejectedValueOnce(new Error('The session did not answer.'));
    await act(() => result.current.publication.publish());

    expect(result.current.publication).toMatchObject({ phase: 'failed', error: 'The session did not answer.' });
    expect(result.current.questions).toEqual([first, second]);
    expect(readPendingSetupQuestions(created)).toEqual([first, second]);

    await act(() => result.current.publication.publish());
    expect(result.current.publication).toMatchObject({ phase: 'added', added: 2 });
    expect(result.current.questions).toEqual([]);
  });

  it('waits out the sign-in limit Create can have used up, then adds the questions', async () => {
    const { result, publishQuestions, wait } = setup({ created, sessionConfig });
    publishQuestions.mockRejectedValueOnce(
      createWorkerAuthRemoteError({ kind: 'worker_nonce', payload: {}, status: 429 }),
    );
    await act(() => result.current.publication.publish());

    expect(wait).toHaveBeenCalledWith(61_000);
    expect(publishQuestions).toHaveBeenCalledTimes(2);
    expect(result.current.publication).toMatchObject({ phase: 'added', added: 2 });
  });

  it('gives a page that comes back the questions that never went in, and reads the session’s config to add them', async () => {
    keepPendingSetupQuestions(created, [first]);
    const { result, publishQuestions, loadSessionConfig } = setup({ created, initialQuestions: [] });
    expect(result.current.questions).toEqual([first]);

    await act(() => result.current.publication.publish());
    expect(loadSessionConfig).toHaveBeenCalledWith(created, { account: '0xabc', providerLike: undefined });
    expect(publishQuestions).toHaveBeenCalledWith(expect.objectContaining({ questions: [first], sessionConfig }));
    expect(readPendingSetupQuestions(created)).toEqual([]);
  });

  it('keeps what is left as the questions change after Create, and nothing before it', () => {
    const { result, rerender } = setup({});
    expect(window.sessionStorage.length).toBe(0);
    rerender({ created });
    expect(readPendingSetupQuestions(created)).toEqual([first, second]);
    expect(result.current.questions).toEqual([first, second]);
  });

  it('refuses a question the template checks refuse, without an upload', async () => {
    const { result, publishQuestions } = setup({
      created,
      sessionConfig,
      initialQuestions: [{ prompt: '', type: 'binary' }],
    });
    await act(() => result.current.publication.publish());
    expect(publishQuestions).not.toHaveBeenCalled();
    expect(result.current.publication.phase).toBe('failed');
    expect(result.current.publication.error).not.toBe('');
  });

  it('does nothing without drafted questions', async () => {
    const { result, publishQuestions } = setup({ created, sessionConfig, initialQuestions: [] });
    await act(() => result.current.publication.publish());
    expect(publishQuestions).not.toHaveBeenCalled();
    expect(result.current.publication.phase).toBe('idle');
  });
});

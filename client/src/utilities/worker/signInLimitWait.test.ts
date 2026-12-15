import { SIGN_IN_LIMIT_WINDOW_MS, waitOutSignInLimit } from './signInLimitWait';
import { createWorkerAuthRemoteError } from './workerAuthRemoteError';

const refusedForTheLimit = () =>
  createWorkerAuthRemoteError({ kind: 'admin_nonce', payload: { error: 'Too many nonce requests.' }, status: 429 });

describe('waitOutSignInLimit', () => {
  it('runs a step once when the Worker takes its sign-in', async () => {
    const wait = jest.fn(async (_ms: number) => {});
    const onWaiting = jest.fn();
    await expect(waitOutSignInLimit(async () => 'done', { onWaiting, wait })).resolves.toBe('done');
    expect(wait).not.toHaveBeenCalled();
    expect(onWaiting).not.toHaveBeenCalled();
  });

  it('waits the minute out and runs the step again when its sign-in met the limit', async () => {
    const seen: string[] = [];
    const wait = jest.fn(async (_ms: number) => {
      seen.push('wait');
    });
    const run = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(refusedForTheLimit())
      .mockResolvedValueOnce('done');
    await expect(
      waitOutSignInLimit(run, { onWaiting: (waiting) => seen.push(waiting ? 'waiting' : 'carrying on'), wait }),
    ).resolves.toBe('done');
    expect(seen).toEqual(['waiting', 'wait', 'carrying on']);
    expect(wait).toHaveBeenCalledWith(SIGN_IN_LIMIT_WINDOW_MS);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('gives up when the second try is refused too', async () => {
    const run = jest.fn<Promise<string>, []>().mockRejectedValue(refusedForTheLimit());
    const onWaiting = jest.fn();
    await expect(waitOutSignInLimit(run, { onWaiting, wait: async () => {} })).rejects.toThrow(
      'Too many sign-in attempts',
    );
    expect(run).toHaveBeenCalledTimes(2);
    expect(onWaiting).toHaveBeenLastCalledWith(false);
  });

  it('does not wait for any other failure', async () => {
    const wait = jest.fn(async (_ms: number) => {});
    const run = jest.fn<Promise<string>, []>().mockRejectedValue(new Error('Worker URL is missing.'));
    await expect(waitOutSignInLimit(run, { wait })).rejects.toThrow('Worker URL is missing.');
    expect(wait).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
  });
});

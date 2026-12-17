import { isWorkerAuthRateLimited } from './workerAuthRemoteError';

/** A little over the minute in which a session Worker takes five sign-in requests from one caller. */
export const SIGN_IN_LIMIT_WINDOW_MS = 61_000;

const waitFor = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', finish, { once: true });
  });

type Options = {
  /** Told true when the wait starts and false when it ends, so the page can say why nothing moves. */
  onWaiting?: (waiting: boolean) => void;
  /** Stop a pending retry if the organiser edits the draft or leaves the page. */
  signal?: AbortSignal;
  wait?: (ms: number) => Promise<void>;
};

/**
 * Runs a step that begins by signing in to a session Worker. Every signed step asks the Worker for its own
 * sign-in, so a run of them (Create with a group per organisation) meets the limit. A step refused for the
 * limit has done nothing yet: it waits the minute out and runs once more.
 */
export const waitOutSignInLimit = async <T>(
  run: () => Promise<T>,
  { onWaiting, wait, signal }: Options = {},
): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    if (!isWorkerAuthRateLimited(error) || signal?.aborted) throw error;
    onWaiting?.(true);
    try {
      if (wait) await wait(SIGN_IN_LIMIT_WINDOW_MS);
      else await waitFor(SIGN_IN_LIMIT_WINDOW_MS, signal);
    } finally {
      onWaiting?.(false);
    }
    if (signal?.aborted) throw signal.reason;
    return run();
  }
};

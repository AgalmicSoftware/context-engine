import { isWorkerAuthRateLimited } from './workerAuthRemoteError';

/** A little over the minute in which a session Worker takes five sign-in requests from one caller. */
export const SIGN_IN_LIMIT_WINDOW_MS = 61_000;

const waitFor = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Options = {
  /** Told true when the wait starts and false when it ends, so the page can say why nothing moves. */
  onWaiting?: (waiting: boolean) => void;
  wait?: (ms: number) => Promise<void>;
};

/**
 * Runs a step that begins by signing in to a session Worker. Every signed step asks the Worker for its own
 * sign-in, so a run of them (Create with a group per organisation) meets the limit. A step refused for the
 * limit has done nothing yet: it waits the minute out and runs once more.
 */
export const waitOutSignInLimit = async <T>(
  run: () => Promise<T>,
  { onWaiting, wait = waitFor }: Options = {},
): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    if (!isWorkerAuthRateLimited(error)) throw error;
    onWaiting?.(true);
    try {
      await wait(SIGN_IN_LIMIT_WINDOW_MS);
    } finally {
      onWaiting?.(false);
    }
    return run();
  }
};

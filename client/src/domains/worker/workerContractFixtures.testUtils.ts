import type { Wallet } from 'ethers';
import type { createSessionEnv } from '../../../../workers/sessionCorsWorker/sessionWorkerRuntimeFixture.mjs';
import type { postSignedAdminWorkerRequest } from '../../utilities/worker/signedAdminWorkerRequest';
type SessionFixture = ReturnType<typeof createSessionEnv>;
type FixtureEnvironment = Omit<SessionFixture['env'], 'DEFAULT_SESSION_SLUG'> &
  Partial<Pick<SessionFixture['env'], 'DEFAULT_SESSION_SLUG'>>;
export const sessionWorkerFixture = (
  value: SessionFixture,
): Omit<SessionFixture, 'admin' | 'env'> & {
  admin: Wallet & { signTypedData?: Wallet['_signTypedData'] };
  env: FixtureEnvironment;
} => value;
export const signedRequestFixture = (
  value: typeof postSignedAdminWorkerRequest,
): ((
  ...args: Parameters<typeof postSignedAdminWorkerRequest>
) => Promise<Partial<Awaited<ReturnType<typeof postSignedAdminWorkerRequest>>>>) => value;

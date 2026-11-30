import type { createSessionEnv } from '../../../../workers/sessionCorsWorker/sessionWorkerRuntimeFixture.mjs';
import type { postSignedAdminWorkerRequest } from '../../utilities/worker/signedAdminWorkerRequest';
type SessionFixture = ReturnType<typeof createSessionEnv>;
type FixtureEnvironment = Omit<SessionFixture['env'], 'DEFAULT_SESSION_SLUG'> &
  Partial<Pick<SessionFixture['env'], 'DEFAULT_SESSION_SLUG'>>;
// Only the Worker's own fixture calls the signer, so its parameters are not named here.
type TypedDataSigner = (...args: never[]) => Promise<string>;
// The fixture's wallet comes from the Worker's ethers 6 where the Worker's packages are installed and from
// ethers 5 where they are not. The two name the typed-data call differently; this is what both have.
type FixtureWallet = { address: string; signTypedData?: TypedDataSigner; _signTypedData?: TypedDataSigner };
export const sessionWorkerFixture = (
  value: SessionFixture,
): Omit<SessionFixture, 'admin' | 'env'> & { admin: FixtureWallet; env: FixtureEnvironment } => value;
export const signedRequestFixture = (
  value: typeof postSignedAdminWorkerRequest,
): ((
  ...args: Parameters<typeof postSignedAdminWorkerRequest>
) => Promise<Partial<Awaited<ReturnType<typeof postSignedAdminWorkerRequest>>>>) => value;

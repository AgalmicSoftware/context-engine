import { canonicalizeSessionSlug } from '../../utilities/session/canonicalSessionContext';
import { resolveSessionCapabilityProjection } from '../../utilities/session/sessionCapabilityProjection';
import { resolveWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery';
import { getUsableSessionWorkerUrl } from '../../utilities/session/sessionWorkerAvailability';
import { autoJoinIntentKey, readPendingAutoJoin } from './workerGroupAutoJoinIntent';

// This validation is needed by the lazy invitation UI, not early URL capture.
export const resolveWorkerGroupAutoJoinContext = (sessionConfig: unknown, sessionSlug: string) => {
  const config = (sessionConfig || {}) as Record<string, unknown>;
  const slug = canonicalizeSessionSlug(sessionSlug);
  const projection = resolveSessionCapabilityProjection(config);
  const sessionId = resolveWorkerCanonicalSessionIdHex(config);
  const workerUrl = getUsableSessionWorkerUrl({ slug, sessionConfig, requireExactWorkerSession: true });
  if (
    !slug ||
    canonicalizeSessionSlug(config.slug) !== slug ||
    !sessionId ||
    !workerUrl ||
    projection.source !== 'profile' ||
    !projection.profileValid ||
    !projection.isWorkerCanonical
  )
    return null;
  return { sessionSlug: slug, sessionId, workerUrl, chainId: projection.hasOnChainComponent ? projection.chainId : 1 };
};

type JoinContext = NonNullable<ReturnType<typeof resolveWorkerGroupAutoJoinContext>>;
type Target = { context: JoinContext; account: string; key: string };
type Joining = Target & { wait: (freshPress: boolean) => Promise<boolean> };

// Only the public destination and the arrival time, never the invitation code.
export const pendingSubmitInvitation = (sessionSlug: string) => {
  const intent = readPendingAutoJoin();
  return intent && intent.sessionSlug === canonicalizeSessionSlug(sessionSlug) ? autoJoinIntentKey(intent) : undefined;
};

// The tab has one invitation banner. Submit can wait for its join without
// handling the invite or starting a second membership request.
let joining: Joining | null = null;
let completed: Target | null = null;

export const trackGroupJoinForSubmit = (current: Joining) => {
  joining = current;
  completed = null;
  return (success = false) => {
    if (joining !== current) return;
    joining = null;
    // The banner can disappear before Submit finishes reading saved answers.
    if (success) completed = { context: current.context, account: current.account, key: current.key };
  };
};

export const groupJoinForSubmit = (
  {
    sessionConfig,
    sessionSlug,
    account,
  }: {
    sessionConfig: unknown;
    sessionSlug: string;
    account: string;
  },
  invitation?: string,
) => {
  const match = joining || (invitation ? completed : null);
  const unavailable = invitation ? Promise.resolve(false) : null;
  if (!match || !account || match.account.toLowerCase() !== account.toLowerCase()) return unavailable;
  if (invitation && match.key !== invitation) return unavailable;
  const target = resolveWorkerGroupAutoJoinContext(sessionConfig, sessionSlug);
  const { context } = match;
  if (
    target?.sessionSlug !== context.sessionSlug ||
    target.sessionId !== context.sessionId ||
    target.workerUrl !== context.workerUrl ||
    target.chainId !== context.chainId
  )
    return unavailable;
  // A Submit resumed after sign-in belongs to the original press, even if the join already failed.
  return joining ? joining.wait(!invitation) : Promise.resolve(true);
};

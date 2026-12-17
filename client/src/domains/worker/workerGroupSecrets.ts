import { groupInvitePolicy } from '../../utilities/session/sessionGroupAccess';
import { ethers } from 'ethers';
import {
  createWorkerGroupPasswordKeys,
  formatGroupInviteToken,
  formatWorkerGroupReadInvite,
  generateOneUseSecret,
  hashOneUseSecret,
  parseGroupInviteToken,
  WORKER_GROUP_INVITE_FRAGMENT_KEY,
  WORKER_GROUP_READ_INVITE_HEADER,
  workerGroupPasswordProblem,
} from '../../../../shared/workerGroupJoin.mjs';
import { buildWorkerGroupAutoJoinPath } from './workerGroupAutoJoin';
import {
  fetchWorkerCanonicalSessionBootstrap,
  normalizeWorkerCanonicalSessionIdHex,
} from '../../utilities/session/sessionWorkerDiscovery.js';
import { setWorkerGroupPassword, type PostSignedWorkerGroupRequest } from './workerGroupPorts';
import { tr } from '../../utilities/i18n/translate';

// The browser side of a group's secrets: it makes them, carries them in a link's fragment (never sent to a
// server) and turns them into what a join sends. A password never reaches the Worker, only its signer and a
// signature; a claim code is sent once, to join, and the Worker stores only its hash.

const keys = createWorkerGroupPasswordKeys(ethers);
// The Worker's canonical ids (it lowercases group ids), so the admin and the joiner derive alike.
const canonical = (sessionId: string) => normalizeWorkerCanonicalSessionIdHex(sessionId) || sessionId;
const groupKey = (groupId: string) => groupId.toLowerCase();

/** The address the Worker stores for a group password. */
export const workerGroupPasswordSigner = (password: string, sessionId: string, groupId: string) =>
  keys.signerOf({ password, sessionId: canonical(sessionId), groupId: groupKey(groupId) });

/** A group's join link, with its secret in the fragment when there is one. */
export const buildWorkerGroupInviteLink = ({
  sessionSlug,
  groupId,
  workerUrl,
  token = '',
}: {
  sessionSlug: string;
  groupId: string;
  workerUrl?: string;
  token?: string;
}): string => {
  const url = new URL(buildWorkerGroupAutoJoinPath(sessionSlug, groupId, workerUrl), window.location.origin);
  if (token) url.hash = `${WORKER_GROUP_INVITE_FRAGMENT_KEY}=${encodeURIComponent(token)}`;
  return url.toString();
};

export type OneUseInvite = { secret: string; hash: string };

/** A batch of one-use claim codes, with the hashes the Worker keeps. */
export const makeOneUseInvites = (count: number): Promise<OneUseInvite[]> =>
  Promise.all(
    Array.from({ length: count }, async () => {
      const secret = generateOneUseSecret();
      return { secret, hash: await hashOneUseSecret(secret) };
    }),
  );

export const oneUseInviteToken = (secret: string) => formatGroupInviteToken({ kind: 'one_use', secret });
export const groupPasswordToken = (password: string) => formatGroupInviteToken({ kind: 'password', password });

/** On-chain columns: index, the claim code and its link. */
export const buildOneUseInvitesCsv = (links: { secret: string; link: string }[]): string =>
  ['index,password,inviteLink', ...links.map(({ secret, link }, index) => `${index},${secret},"${link}"`)].join('\n');

export type WorkerGroupJoinCredentials = { secret: string } | { proof: string };

/**
 * What a join sends for a held token: the claim code, or a password's signature for this address. A password takes
 * about a second to stretch. Null for a token that isn't usable yet (an invite code).
 */
export const buildWorkerGroupJoinCredentials = async ({
  token,
  sessionId,
  groupId,
  address,
}: {
  token: string;
  sessionId: string;
  groupId: string;
  address: string;
}): Promise<WorkerGroupJoinCredentials | null> => {
  const parsed = parseGroupInviteToken(token);
  if (parsed?.kind === 'one_use') return { secret: parsed.secret };
  if (parsed?.kind === 'password') {
    if (!address) throw new Error(tr('Sign in with a wallet or passkey account to use a group password.'));
    return {
      proof: await keys.signJoin({
        password: parsed.password,
        sessionId: canonical(sessionId),
        groupId: groupKey(groupId),
        address,
      }),
    };
  }
  return null;
};

/**
 * A private session's read header for a held group password: the password's key signs a statement naming the session
 * and group, not a person. Null for a token that can't make one (a claim code is spent by joining, not reading).
 */
export const buildWorkerGroupReadHeader = async ({
  token,
  sessionId,
  groupId,
}: {
  token: string;
  sessionId: string;
  groupId: string;
}): Promise<string | null> => {
  const parsed = parseGroupInviteToken(token);
  if (parsed?.kind !== 'password') return null;
  const group = groupKey(groupId);
  const proof = await keys.signRead({ password: parsed.password, sessionId: canonical(sessionId), groupId: group });
  return formatWorkerGroupReadInvite({ groupId: group, proof });
};

// Ask the same public entry point as an invitee. Ignore this browser's
// held proof and admin sign-in so they cannot make a mistyped password pass.
export const verifyGroupReadLink = async ({
  sessionId,
  sessionSlug,
  workerUrl,
  groupId,
  token,
}: {
  sessionId: string;
  sessionSlug: string;
  workerUrl: string;
  groupId: string;
  token: string;
}) => {
  const proof = await buildWorkerGroupReadHeader({ sessionId, groupId, token });
  if (!proof) return false;
  const result = await fetchWorkerCanonicalSessionBootstrap({
    sessionSlug,
    expectedSessionId: sessionId,
    workerQueryValue: workerUrl,
    fetchImpl: (url, init) => {
      const headers = new Headers(init?.headers);
      headers.set(WORKER_GROUP_READ_INVITE_HEADER, proof);
      return fetch(url, { ...init, headers });
    },
  });
  // A session opened to everyone since the page loaded cannot verify a password.
  return !result.config.privateSession && !!groupInvitePolicy(result.config).audience?.includes(groupId);
};

/** Sets or replaces a Group Password group's password: only its signer address reaches the Worker. */
export const saveWorkerGroupPassword = async ({
  password,
  passwordCopyId,
  groupId,
  sessionId,
  sessionSlug,
  postSignedRequest,
}: {
  password: string;
  passwordCopyId?: string;
  groupId: string;
  sessionId: string;
  sessionSlug: string;
  postSignedRequest: PostSignedWorkerGroupRequest;
}) => {
  const problem = workerGroupPasswordProblem(password);
  if (problem) throw new Error(tr('Group password: {problem}', { problem }));
  const signer = await workerGroupPasswordSigner(password, sessionId, groupId);
  return setWorkerGroupPassword({ groupId, sessionId, sessionSlug, postSignedRequest, signer, passwordCopyId });
};

// SPDX-License-Identifier: MPL-2.0

import { signedInHereAs } from './workerAuthTokenCache';

// The groups someone is in, as last loaded with their sign-in, so that after a page load, which locks the
// account key, a session still shows them without asking for the passkey. Only each group's id and name are
// kept, for one account: another account, or signing out (clientAuthLogout), forgets them.

const STORAGE_KEY = 'ce:rememberedGroups';

export type RememberedGroup = { groupId: string; label: string };
type Session = { sessionId: string; sessionSlug: string };
type Stored = { account: string; sessions: Record<string, RememberedGroup[]> };

const owner = (account: unknown): string =>
  String(account || '')
    .trim()
    .toLowerCase();
const sessionKey = ({ sessionId, sessionSlug }: Session): string => `${sessionId}/${sessionSlug}`;

// Storage can be unavailable or full; the groups then show only after a sign-in, as before.
const readStored = (): Stored | null => {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return typeof stored?.account === 'string' && stored.sessions && typeof stored.sessions === 'object'
      ? stored
      : null;
  } catch {
    return null;
  }
};
const writeStored = (stored: Stored | null): void => {
  try {
    if (stored) localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // As above.
  }
};

/** The groups this account was last seen in for a session; none for any other account. */
export const readRememberedGroups = (account: unknown, session: Session): RememberedGroup[] => {
  const who = owner(account);
  const stored = who ? readStored() : null;
  const groups = stored?.account === who ? stored.sessions[sessionKey(session)] : null;
  return Array.isArray(groups)
    ? groups.filter((group) => typeof group?.groupId === 'string' && typeof group.label === 'string')
    : [];
};

/** Remembers the groups this account is in, as just loaded with its sign-in. */
export const rememberGroups = (account: unknown, session: Session, groups: RememberedGroup[]): void => {
  const who = owner(account);
  // A load that ends after a sign-out or account switch, here or in another tab, is not remembered.
  if (!who || !session.sessionId || !session.sessionSlug || !signedInHereAs(who)) return;
  const stored = readStored();
  const sessions = stored?.account === who ? { ...stored.sessions } : {};
  if (groups.length) sessions[sessionKey(session)] = groups.map(({ groupId, label }) => ({ groupId, label }));
  else delete sessions[sessionKey(session)];
  writeStored(Object.keys(sessions).length ? { account: who, sessions } : null);
};

/** Forgets another account's groups once this account signs in. */
export const forgetOtherAccountsGroups = (account: unknown): void => {
  const who = owner(account);
  const stored = who ? readStored() : null;
  if (stored && stored.account !== who) writeStored(null);
};

/** Forgets every remembered group, as signing out does. */
export const forgetRememberedGroups = (): void => writeStored(null);

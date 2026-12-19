import { tr } from '../i18n/translate';
import { readPublicBoolEnv, readPublicEnv } from '../../variables/publicEnv.js';
import { KNOWN_SESSIONS, rememberDirectorySession } from './knownSessionsFile';

export type DirectoryIdentity = { slug: string; workerUrl: string; sessionId: string };
export type DirectoryMode = 'link' | 'listed' | 'off';
export const directoryMode = (choice: unknown): DirectoryMode =>
  choice === 'off' || choice === 'listed' ? choice : 'link';
export const sessionDirectoryEnabled = () =>
  typeof window !== 'undefined' &&
  (window.location.hostname === 'contextengine.sh' ||
    !!readPublicEnv('REACT_APP_CE_SESSION_DIRECTORY_URL') ||
    readPublicBoolEnv('REACT_APP_CE_SESSION_DIRECTORY', false));

const builtIns = new Set([
  ...Object.keys(KNOWN_SESSIONS),
  'general',
  'new',
  'demo',
  'demo-1',
  'demo-2',
  'demo-interview',
  'debate',
  'constructor',
  'prototype',
  'admin',
  'settings',
]);
const validSlug = (slug: string) => /^[a-z0-9][a-z0-9_-]{0,127}$/.test(slug);
const workerOrigin = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.workers\.dev$/;
export const directorySlug = (path: string, search: string) => {
  const query = new URLSearchParams(search);
  const slug = /^\/group\/[^/]+\/admin\/?$/.test(path)
    ? query.get('sessionSlug') || ''
    : /^\/session\/([^/]+)/.exec(path)?.[1] || '';
  return validSlug(slug) && !builtIns.has(slug) && !query.has('worker') ? slug : '';
};

type Entry = { worker: string; sessionId: string };
const validEntry = (data: Entry) =>
  typeof data?.worker === 'string' &&
  workerOrigin.test(data.worker) &&
  typeof data.sessionId === 'string' &&
  /^0x(?!0{32})[0-9a-f]{32}$/.test(data.sessionId);

// Listing is separate from lookup. An opted-out room can only be opened by its link.
export async function readListedSessions(signal: AbortSignal) {
  const entries: (Entry & { slug: string })[] = [];
  for (;;) {
    const after = entries.at(-1)?.slug;
    const response = await fetch('/session-directory/v1/listed' + (after ? '?after=' + after : ''), {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
      signal,
    });
    if (response.status !== 200) throw new Error(tr('Could not check the session. Try again.'));
    const page = await response.json();
    if (!Array.isArray(page) || page.length > 100) throw new Error(tr('Could not check the session. Try again.'));
    for (const item of page) {
      if (
        !validEntry(item) ||
        typeof item.slug !== 'string' ||
        !validSlug(item.slug) ||
        item.slug <= (entries.at(-1)?.slug || '')
      ) {
        throw new Error(tr('Could not check the session. Try again.'));
      }
      entries.push(item);
    }
    if (page.length < 100) return entries.filter(({ slug }) => !builtIns.has(slug));
  }
}
async function requestEntry(slug: string, fetchImpl: typeof fetch, claim?: Entry, signal?: AbortSignal) {
  if (!validSlug(slug)) throw new Error(tr('Could not check the session. Try again.'));
  if (builtIns.has(slug)) return 'taken';
  const abort = new AbortController();
  const cancel = () => abort.abort();
  const timer = setTimeout(cancel, 8500);
  signal?.addEventListener('abort', cancel);
  try {
    const response = await fetchImpl('/session-directory/v1/sessions/' + slug, {
      method: claim ? 'POST' : 'GET',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: abort.signal,
      ...(claim ? { body: JSON.stringify(claim), headers: { 'Content-Type': 'application/json' } } : {}),
    });
    if (response.status === 404) return null;
    if (response.status === 409) return 'taken';
    if (response.status !== 200) throw new Error(tr('Could not check the session. Try again.'));
    const data = await response.json();
    if (!validEntry(data) || Object.keys(data).length !== 2)
      throw new Error(tr('Could not check the session. Try again.'));
    return { worker: data.worker as string, sessionId: data.sessionId as string };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export const directoryAvailable = async (slug: string, signal: AbortSignal) =>
  (await requestEntry(slug, fetch, undefined, signal)) === null;

// Checking a link for an explicit Worker must never change where the current tab routes that name.
export const directoryMatches = async ({ slug, workerUrl, sessionId }: DirectoryIdentity, signal: AbortSignal) => {
  const entry = await requestEntry(slug, fetch, undefined, signal);
  return !!entry && entry !== 'taken' && entry.worker === workerUrl && entry.sessionId === sessionId;
};

export const lookupDirectory = async (slug: string, fetchImpl = fetch, signal?: AbortSignal) => {
  const entry = await requestEntry(slug, fetchImpl, undefined, signal);
  if (entry === 'taken' || !entry) return null;
  if (!signal?.aborted) rememberDirectorySession(slug, entry);
  return entry;
};

export const registerSessionLink = async ({ workerUrl, slug, sessionId }: DirectoryIdentity, fetchImpl = fetch) => {
  const worker = workerUrl.replace(/\/+$/, '');
  if (!workerOrigin.test(worker) || !/^0x(?!0{32})[0-9a-f]{32}$/.test(sessionId))
    throw new Error(tr('Could not check the session. Try again.'));
  const entry = await requestEntry(slug, fetchImpl, { worker, sessionId });
  if (!entry || entry === 'taken' || entry.worker !== worker || entry.sessionId !== sessionId)
    throw new Error(tr('Could not check the session. Try again.'));
  rememberDirectorySession(slug, entry);
};

/** @file useSessionContextSources.ts: the context sources a reader may see, and their text for the AI. */
import { useCallback, useEffect, useRef, useState } from 'react';

import { contextCardsOn, participantsMayAddContext } from '@ce-shared/sessionContextSources.mjs';
import { buildSessionContextPrompt } from '@ce-shared/sessionContextText.mjs';
import { canonicalizeSessionSlug } from '../session/sessionSlug';
import { getUsableSessionWorkerUrl } from '../session/sessionWorkerAvailability';
import { resolveWorkerCanonicalSessionIdHex } from '../session/sessionWorkerDiscovery';
import { isConfiguredAdmin } from '../storage/storageClient';
import { requiresLitForSessionStorage, usesCloudflareSessionStorage } from '../storage/sessionStorageConfig';
import {
  hasCachedWorkerSessionToken,
  isWorkerSignInNeededError,
  subscribeWorkerSessionToken,
} from '../worker/workerAuth.js';
import { subscribeWorkerGroupsChanged } from '../worker/workerGroupChangeEvents';
import {
  listContextSources,
  loadContextSourcesForAi,
  workerAcceptsParticipantContext,
  workerAcceptsParticipantLinks,
  workerReadsPostLinks,
  workerSupportsContextCards,
  type ContextSource,
} from './contextSources';
import { tr } from '../i18n/translate';

/** Context sources need Worker storage the Worker can read: not Arweave, not Lit-encrypted. */
export const supportsContextSources = (sessionConfig: unknown): boolean =>
  usesCloudflareSessionStorage(sessionConfig) && !requiresLitForSessionStorage(sessionConfig);

/** True once the session's end time has passed, when the Worker stops taking participants' additions. */
const sessionHasEnded = (sessionConfig: unknown): boolean => {
  const endsAt = Date.parse(String((sessionConfig as { sessionEndsAt?: unknown } | null)?.sessionEndsAt ?? ''));
  return Number.isFinite(endsAt) && endsAt <= Date.now();
};

const CONTEXT_SOURCES_CHANGED_EVENT = 'ce:context-sources-changed';

/** Has this session's context lists read again: a source was added or replaced elsewhere on the page. */
export const announceContextSourcesChanged = (sessionSlug: string): void => {
  window.dispatchEvent(
    new CustomEvent(CONTEXT_SOURCES_CHANGED_EVENT, { detail: canonicalizeSessionSlug(sessionSlug) }),
  );
};

type Input = { sessionSlug: string; sessionConfig: unknown; account?: unknown; enabled?: boolean };
type ListInput = Input & {
  offersAdding?: boolean;
  /**
   * A page's own list, read as it opens: it never asks for the passkey. An admin it could not sign in quietly
   * is told so (`signInNeeded`), with a sign-in to offer; anyone else sees what a signed-out visitor sees.
   */
  quiet?: boolean;
};

export type SessionContextSourcesState = ReturnType<typeof useSessionContextSources>;

const NO_SOURCES: ContextSource[] = [];

/** Whose sources these are: another session, reader, role or Worker never sees them. */
const contextSourcesIdentity = (input: Input, isAdmin: boolean): string =>
  JSON.stringify([
    input.sessionSlug,
    String(input.account || '').toLowerCase(),
    isAdmin,
    getUsableSessionWorkerUrl({ slug: input.sessionSlug, sessionConfig: input.sessionConfig }),
    resolveWorkerCanonicalSessionIdHex(input.sessionConfig),
  ]);

export function useSessionContextSources({
  sessionSlug,
  sessionConfig,
  account = '',
  enabled = true,
  offersAdding = true,
  quiet = false,
}: ListInput) {
  const supported = supportsContextSources(sessionConfig);
  const isAdmin = isConfiguredAdmin(sessionConfig, { account });
  const identity = contextSourcesIdentity({ sessionSlug, sessionConfig, account }, isAdmin);
  const configRef = useRef(sessionConfig);
  configRef.current = sessionConfig;
  const [revision, setRevision] = useState(0);
  // Only a first list may ask to sign in, and not a quiet one; later ones follow a sign-in or group change elsewhere.
  const listedFor = useRef('');
  const [state, setState] = useState<{
    identity: string;
    sources: ContextSource[];
    loading: boolean;
    error: string;
    signInNeeded?: boolean;
  }>({
    identity: '',
    sources: [],
    loading: false,
    error: '',
  });
  const active = enabled && supported && !!sessionSlug;
  useEffect(() => {
    if (!active) {
      listedFor.current = '';
      setState({ identity, sources: [], loading: false, error: '' });
      return undefined;
    }
    const prompt = !quiet && listedFor.current !== identity;
    listedFor.current = identity;
    let current = true;
    // Only a reload for the same identity keeps the current list while loading.
    setState((prev) =>
      prev.identity === identity
        ? { ...prev, loading: true, error: '' }
        : { identity, sources: [], loading: true, error: '' },
    );
    listContextSources({
      sessionSlug,
      sessionConfig: configRef.current,
      context: { account },
      asAdmin: isAdmin,
      prompt,
    })
      .then((sources) => current && setState({ identity, sources, loading: false, error: '' }))
      .catch((error: unknown) => {
        if (current) {
          setState({
            identity,
            sources: [],
            loading: false,
            error: error instanceof Error ? error.message : tr('Context sources could not be read.'),
            signInNeeded: isWorkerSignInNeededError(error),
          });
        }
      });
    return () => {
      current = false;
    };
  }, [active, identity, sessionSlug, account, isAdmin, revision, quiet]);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  // A source added from elsewhere, as a Group Conversation's transcript, shows here without a page reload.
  useEffect(() => {
    if (!active) return undefined;
    const slug = canonicalizeSessionSlug(sessionSlug);
    const hear = (event: Event) => {
      if ((event as CustomEvent<unknown>).detail === slug) reload();
    };
    window.addEventListener(CONTEXT_SOURCES_CHANGED_EVENT, hear);
    return () => window.removeEventListener(CONTEXT_SOURCES_CHANGED_EVENT, hear);
  }, [active, sessionSlug, reload]);
  // A token or a new membership can open files the last list couldn't show; an admin's quiet list, a token.
  useEffect(() => {
    if (!active || (isAdmin && !quiet)) return undefined;
    const stopHearingToken = subscribeWorkerSessionToken(reload);
    const stopHearingGroups = isAdmin ? () => {} : subscribeWorkerGroupsChanged(reload);
    return () => {
      stopHearingToken();
      stopHearingGroups();
    };
  }, [active, isAdmin, quiet, reload]);
  // Someone signed in whose browser holds no token, as after a declined sign-in, can't yet be shown their
  // groups' files, so the page offers it.
  const [hiddenFor, setHiddenFor] = useState('');
  useEffect(() => {
    if (!active || isAdmin || !account) {
      setHiddenFor('');
      return undefined;
    }
    let current = true;
    void hasCachedWorkerSessionToken({ sessionSlug, sessionConfig: configRef.current, context: { account } }).then(
      (holdsToken) => current && setHiddenFor(holdsToken ? '' : identity),
    );
    return () => {
      current = false;
    };
  }, [active, isAdmin, account, sessionSlug, revision, identity]);
  // Checked only where adding is on offer. Only someone signed in can add; anyone else is asked to log in.
  const [workerAccepts, setWorkerAccepts] = useState({ identity: '', files: false, links: false });
  // Cards are written only by someone signed in, on a Worker that keeps them,
  // and only from a list that offers changes: the AI's context asks nothing.
  const [writer, setWriter] = useState({ identity: '', cards: false, posts: false });
  // Whether an at:// link to a post is a link here, asked of the Worker where someone could add one.
  const canWrite = active && offersAdding && !!account;
  useEffect(() => {
    if (!canWrite) return undefined;
    let current = true;
    const options = { sessionSlug, sessionConfig: configRef.current, context: { account } };
    void Promise.all([workerSupportsContextCards(options), workerReadsPostLinks(options)]).then(([cards, posts]) => {
      if (current) setWriter({ identity, cards, posts });
    });
    return () => {
      current = false;
    };
  }, [canWrite, identity, sessionSlug, account]);
  const offered = active && offersAdding && participantsMayAddContext(sessionConfig) && !sessionHasEnded(sessionConfig);
  const mayAdd = offered && !!account;
  const acceptsFiles = workerAccepts.identity === identity && workerAccepts.files;
  const writerReady = canWrite && writer.identity === identity;
  useEffect(() => {
    if (!offered) return undefined;
    let current = true;
    const options = { sessionSlug, sessionConfig: configRef.current, context: { account } };
    void Promise.all([workerAcceptsParticipantContext(options), workerAcceptsParticipantLinks(options)]).then(
      ([files, links]) => current && setWorkerAccepts({ identity, files, links }),
    );
    return () => {
      current = false;
    };
  }, [offered, sessionSlug, account, identity]);
  // The render that changes identity runs before the effect clears the old list.
  const { identity: loadedFor, ...loaded } = state;
  const fresh = loadedFor === identity;
  const loading = fresh ? loaded.loading : active;
  return {
    sources: fresh ? loaded.sources : NO_SOURCES,
    loading,
    error: fresh ? loaded.error : '',
    // An admin's quiet list that needs a sign-in, which the page offers.
    signInNeeded: fresh && !loaded.loading && !!loaded.signInNeeded,
    supported,
    isAdmin,
    participantsCanAdd: mayAdd && acceptsFiles,
    // Someone signed out, where they could add once logged in.
    signInToAdd: offered && !account && acceptsFiles,
    // Links need a Worker that takes them from participants too.
    participantsCanAddLinks: mayAdd && acceptsFiles && workerAccepts.links,
    // Not offered while the list, and any sign-in it asked for, is still under way.
    groupFilesHidden: active && hiddenFor === identity && !loading,
    // Whether this reader may write cards here: where the session has cards on, an admin any
    // source's, anyone else their own sources', and only while they could still add context,
    // as the Worker rules.
    cardsSupported: writerReady && writer.cards && contextCardsOn(sessionConfig) && (isAdmin || mayAdd),
    postLinksSupported: writerReady && writer.posts,
    reload,
  };
}

/**
 * The shared context block for an AI acting for this reader: the session's
 * notes and links plus the sources this reader may see. '' while loading or
 * when there is nothing, and with no room (totalChars 0), which reads no source.
 */
export function useSessionContextPrompt({ totalChars, ...input }: Input & { totalChars: number }) {
  const { sources, loading, isAdmin } = useSessionContextSources({ ...input, offersAdding: false });
  const identity = contextSourcesIdentity(input, isAdmin);
  const [prompt, setPrompt] = useState({ identity: '', text: '' });
  const configRef = useRef(input.sessionConfig);
  configRef.current = input.sessionConfig;
  const notes = JSON.stringify((input.sessionConfig as { sessionContext?: unknown } | null)?.sessionContext ?? null);
  useEffect(() => {
    let current = true;
    const options = {
      sessionSlug: input.sessionSlug,
      sessionConfig: configRef.current,
      context: { account: input.account },
      asAdmin: isAdmin,
    };
    if (!totalChars) {
      setPrompt({ identity, text: '' });
      return;
    }
    void loadContextSourcesForAi(sources, options).then((loaded) => {
      if (!current) return;
      const text = buildSessionContextPrompt({ sessionContext: JSON.parse(notes), sources: loaded, totalChars }).text;
      setPrompt({ identity, text });
    });
    return () => {
      current = false;
    };
  }, [sources, notes, totalChars, identity, input.sessionSlug, input.account, isAdmin]);
  return { text: prompt.identity === identity ? prompt.text : '', loading, sources, isAdmin };
}

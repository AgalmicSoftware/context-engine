import { act, renderHook, waitFor } from '@testing-library/react';

import {
  workerAcceptsParticipantContext,
  workerAcceptsParticipantLinks,
  workerReadsPostLinks,
  workerSupportsContextCards,
  type ContextSource,
  type ContextSourceOptions,
} from './contextSources';
import {
  announceContextSourcesChanged,
  useSessionContextPrompt,
  useSessionContextSources,
} from './useSessionContextSources';
import { WorkerSignInNeededError } from '../worker/workerAuth.js';

const mockRequests: Array<{ options: ContextSourceOptions; resolve: (sources: ContextSource[]) => void }> = [];

jest.mock('../storage/sessionStorageConfig', () => ({
  ...jest.requireActual<object>('../storage/sessionStorageConfig'),
  usesCloudflareSessionStorage: () => true,
  requiresLitForSessionStorage: () => false,
}));
let mockTokenHeld = false;
let mockHearToken: () => void = () => undefined;
let mockHearGroups: () => void = () => undefined;
jest.mock('../worker/workerAuth.js', () => {
  const { WorkerSignInNeededError, isWorkerSignInNeededError } =
    jest.requireActual<typeof import('../worker/workerAuth.js')>('../worker/workerAuth.js');
  return {
    WorkerSignInNeededError,
    isWorkerSignInNeededError,
    hasCachedWorkerSessionToken: async () => mockTokenHeld,
    subscribeWorkerSessionToken: (listener: () => void) => {
      mockHearToken = listener;
      return () => undefined;
    },
  };
});
jest.mock('../worker/workerGroupChangeEvents', () => ({
  subscribeWorkerGroupsChanged: (listener: () => void) => {
    mockHearGroups = listener;
    return () => undefined;
  },
}));
jest.mock('./contextSources', () => ({
  workerAcceptsParticipantContext: jest.fn(async () => true),
  workerAcceptsParticipantLinks: jest.fn(async () => false),
  workerSupportsContextCards: jest.fn(async () => true),
  workerReadsPostLinks: jest.fn(async () => true),
  listContextSources: jest.fn(
    (options: ContextSourceOptions) => new Promise((resolve) => mockRequests.push({ options, resolve })),
  ),
  loadContextSourcesForAi: jest.fn(async (sources: ContextSource[], options: ContextSourceOptions) =>
    sources.map((source) => ({
      title: source.title,
      kind: source.kind,
      text: `${source.title} as read by ${String((options.context as { account?: unknown }).account)}`,
    })),
  ),
}));

const ADMIN = '0xaaaa000000000000000000000000000000000001';
const READER = '0xbbbb000000000000000000000000000000000002';
const config = (workerUrl = 'https://worker-one.example') => ({ adminAddresses: [ADMIN], corsWorkerUrl: workerUrl });
const source = (id: string, adminsOnly = false): ContextSource => ({
  id,
  kind: 'file',
  title: `Source ${id}`,
  url: '',
  mime: 'text/plain',
  size: 1,
  createdAt: '',
  adminsOnly,
  lockedGroupIds: [],
  addedBy: '',
  addedByAgent: false,
  adderName: '',
  fetchedAt: '',
  reading: null,
});
type HookProps = { sessionSlug: string; sessionConfig: unknown; account: string };
const resolveLatest = (sources: ContextSource[]) =>
  act(async () => {
    mockRequests[mockRequests.length - 1].resolve(sources);
  });

beforeEach(() => {
  mockRequests.length = 0;
});

describe('useSessionContextSources', () => {
  const mount = (account: string) =>
    renderHook((props: HookProps) => useSessionContextSources(props), {
      initialProps: { sessionSlug: 'salon', sessionConfig: config(), account },
    });

  it('lets signed-in people add files unless the session limits it or their Worker can’t', async () => {
    const { result, rerender } = mount(READER);
    await resolveLatest([]);
    await waitFor(() => expect(result.current.participantsCanAdd).toBe(true));

    rerender({
      sessionSlug: 'salon',
      sessionConfig: { ...config(), contextAdditionPolicy: 'admin_only' } as ReturnType<typeof config>,
      account: READER,
    });
    expect(result.current.participantsCanAdd).toBe(false);

    rerender({ sessionSlug: 'salon', sessionConfig: config(), account: '' });
    expect(result.current.participantsCanAdd).toBe(false);

    jest.mocked(workerAcceptsParticipantContext).mockResolvedValueOnce(false);
    const older = mount(READER);
    await resolveLatest([]);
    await act(async () => undefined);
    expect(older.result.current.participantsCanAdd).toBe(false);
  });

  it('offers links where the Worker takes them from participants, and no adding once the session ends', async () => {
    jest.mocked(workerAcceptsParticipantLinks).mockResolvedValueOnce(true);
    const { result, rerender } = mount(READER);
    await resolveLatest([]);
    await waitFor(() => expect(result.current.participantsCanAddLinks).toBe(true));
    expect(result.current.participantsCanAdd).toBe(true);

    rerender({
      sessionSlug: 'salon',
      sessionConfig: { ...config(), sessionEndsAt: '2020-01-01T00:00:00.000Z' } as ReturnType<typeof config>,
      account: READER,
    });
    expect([result.current.participantsCanAdd, result.current.participantsCanAddLinks]).toEqual([false, false]);

    // A Worker from before 0.9.2 takes participants' files but not their links.
    const older = mount(READER);
    await resolveLatest([]);
    await waitFor(() => expect(older.result.current.participantsCanAdd).toBe(true));
    expect(older.result.current.participantsCanAddLinks).toBe(false);
  });

  it('asks someone signed out to log in only where they could add once logged in', async () => {
    const signedOut = mount('');
    await resolveLatest([]);
    await waitFor(() => expect(signedOut.result.current.signInToAdd).toBe(true));
    expect(signedOut.result.current.participantsCanAdd).toBe(false);

    const signedIn = mount(READER);
    await resolveLatest([]);
    await waitFor(() => expect(signedIn.result.current.participantsCanAdd).toBe(true));
    expect(signedIn.result.current.signInToAdd).toBe(false);

    signedOut.rerender({
      sessionSlug: 'salon',
      sessionConfig: { ...config(), contextAdditionPolicy: 'admin_only' } as ReturnType<typeof config>,
      account: '',
    });
    expect(signedOut.result.current.signInToAdd).toBe(false);

    jest.mocked(workerAcceptsParticipantContext).mockResolvedValueOnce(false);
    const olderWorker = mount('');
    await resolveLatest([]);
    await act(async () => undefined);
    expect(olderWorker.result.current.signInToAdd).toBe(false);
  });

  it('skips the Worker check where adding isn’t on offer, as for the AI’s context', async () => {
    jest.mocked(workerAcceptsParticipantContext).mockClear();
    jest.mocked(workerSupportsContextCards).mockClear();
    renderHook(() =>
      useSessionContextSources({ sessionSlug: 'salon', sessionConfig: config(), account: READER, offersAdding: false }),
    );
    await resolveLatest([]);
    expect(workerAcceptsParticipantContext).not.toHaveBeenCalled();
    renderHook(() =>
      useSessionContextPrompt({ sessionSlug: 'salon', sessionConfig: config(), account: READER, totalChars: 100 }),
    );
    await resolveLatest([]);
    expect(workerAcceptsParticipantContext).not.toHaveBeenCalled();
    expect(workerSupportsContextCards).not.toHaveBeenCalled();
  });

  it('offers card writing only to someone signed in, on a Worker that keeps cards, in a session with cards on', async () => {
    jest.mocked(workerSupportsContextCards).mockClear();
    const cardsOn = { ...config(), contextCardsEnabled: true } as ReturnType<typeof config>;
    const mountOn = (account: string) =>
      renderHook(() => useSessionContextSources({ sessionSlug: 'salon', sessionConfig: cardsOn, account }));
    const signedIn = mountOn(READER);
    await resolveLatest([]);
    await waitFor(() => expect(signedIn.result.current.cardsSupported).toBe(true));
    const signedOut = mountOn('');
    await resolveLatest([]);
    expect(signedOut.result.current.cardsSupported).toBe(false);
    expect(workerSupportsContextCards).toHaveBeenCalledTimes(1);
    // Cards are off unless an admin turned them on, whatever the Worker keeps.
    const off = mount(ADMIN);
    await resolveLatest([]);
    await waitFor(() => expect(workerSupportsContextCards).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    expect(off.result.current.cardsSupported).toBe(false);
    jest.mocked(workerSupportsContextCards).mockClear();
    jest.mocked(workerSupportsContextCards).mockResolvedValueOnce(false);
    const older = mountOn(ADMIN);
    await resolveLatest([]);
    await waitFor(() => expect(workerSupportsContextCards).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(older.result.current.cardsSupported).toBe(false);
    // Where the Worker would refuse a participant's card, it isn't offered: context limited to admins,
    // or a session that has ended. An admin still may.
    const limited = { ...cardsOn, contextAdditionPolicy: 'admin_only' } as ReturnType<typeof config>;
    const ended = { ...cardsOn, sessionEndsAt: '2020-01-01T00:00:00.000Z' } as ReturnType<typeof config>;
    for (const sessionConfig of [limited, ended]) {
      const before = jest.mocked(workerSupportsContextCards).mock.calls.length;
      const reader = renderHook(() =>
        useSessionContextSources({ sessionSlug: 'salon', sessionConfig, account: READER }),
      );
      const admin = renderHook(() => useSessionContextSources({ sessionSlug: 'salon', sessionConfig, account: ADMIN }));
      await waitFor(() => expect(admin.result.current.cardsSupported).toBe(true));
      await waitFor(() => expect(workerSupportsContextCards).toHaveBeenCalledTimes(before + 2));
      expect(reader.result.current.cardsSupported).toBe(false);
    }
  });

  it('takes at:// links to posts only where the Worker reads them, asked only where someone signed in could add', async () => {
    jest.mocked(workerReadsPostLinks).mockClear();
    const signedIn = mount(READER);
    await resolveLatest([]);
    await waitFor(() => expect(signedIn.result.current.postLinksSupported).toBe(true));
    const signedOut = mount('');
    await resolveLatest([]);
    expect(signedOut.result.current.postLinksSupported).toBe(false);
    expect(workerReadsPostLinks).toHaveBeenCalledTimes(1);
    jest.mocked(workerReadsPostLinks).mockResolvedValueOnce(false);
    const older = mount(ADMIN);
    await resolveLatest([]);
    await waitFor(() => expect(workerReadsPostLinks).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    expect(older.result.current.postLinksSupported).toBe(false);
  });

  it('lists again when a token or a new membership arrives, as they can open a group’s files', async () => {
    mockTokenHeld = false;
    const { result } = mount(READER);
    await resolveLatest([source('public')]);
    await waitFor(() => expect(result.current.groupFilesHidden).toBe(true));
    const before = mockRequests.length;

    mockTokenHeld = true;
    act(() => mockHearToken());
    expect(mockRequests.length).toBe(before + 1);
    await resolveLatest([source('public'), source('locked')]);
    expect(result.current.sources.map(({ id }) => id)).toEqual(['public', 'locked']);
    await waitFor(() => expect(result.current.groupFilesHidden).toBe(false));

    act(() => mockHearGroups());
    expect(mockRequests.length).toBe(before + 2);
    await resolveLatest([]);
  });

  it('lets only a reader’s first list ask them to sign in, and offers group files only once it has loaded', async () => {
    mockTokenHeld = false;
    const { result, rerender } = mount(READER);
    expect(mockRequests[mockRequests.length - 1].options.prompt).toBe(true);
    await act(async () => undefined);
    // The list, and any sign-in it asked for, is still under way.
    expect(result.current.groupFilesHidden).toBe(false);
    await resolveLatest([source('public')]);
    await waitFor(() => expect(result.current.groupFilesHidden).toBe(true));
    act(() => mockHearToken());
    expect(mockRequests[mockRequests.length - 1].options.prompt).toBe(false);
    act(() => mockHearGroups());
    expect(mockRequests[mockRequests.length - 1].options.prompt).toBe(false);
    rerender({ sessionSlug: 'salon', sessionConfig: config(), account: ADMIN });
    expect(mockRequests[mockRequests.length - 1].options.prompt).toBe(true);
    await resolveLatest([]);
    // A list hidden and shown again is a first list once more.
    const shown = renderHook((props: HookProps & { enabled: boolean }) => useSessionContextSources(props), {
      initialProps: { sessionSlug: 'salon', sessionConfig: config(), account: READER, enabled: true },
    });
    await resolveLatest([]);
    shown.rerender({ sessionSlug: 'salon', sessionConfig: config(), account: READER, enabled: false });
    shown.rerender({ sessionSlug: 'salon', sessionConfig: config(), account: READER, enabled: true });
    expect(mockRequests[mockRequests.length - 1].options.prompt).toBe(true);
    await resolveLatest([]);
  });

  it('never asks in a quiet list, and tells an admin it could not sign in quietly, until a token arrives', async () => {
    const quiet = renderHook((props: HookProps & { quiet: boolean }) => useSessionContextSources(props), {
      initialProps: { sessionSlug: 'salon', sessionConfig: config(), account: ADMIN, quiet: true },
    });
    expect(mockRequests[mockRequests.length - 1].options).toEqual(
      expect.objectContaining({ asAdmin: true, prompt: false }),
    );
    await act(async () => {
      mockRequests[mockRequests.length - 1].resolve(Promise.reject(new WorkerSignInNeededError()) as never);
    });
    await waitFor(() => expect(quiet.result.current.signInNeeded).toBe(true));
    // Its sign-in, made from the page, lists again.
    act(() => mockHearToken());
    expect(mockRequests[mockRequests.length - 1].options.prompt).toBe(false);
    await resolveLatest([source('admins', true)]);
    await waitFor(() => expect(quiet.result.current.signInNeeded).toBe(false));
    expect(quiet.result.current.sources.map(({ id }) => id)).toEqual(['admins']);
  });

  it('asks nothing of admins or signed-out readers about groups’ files', async () => {
    mockTokenHeld = false;
    const admin = mount(ADMIN);
    await resolveLatest([]);
    await act(async () => undefined);
    expect(admin.result.current.groupFilesHidden).toBe(false);
    const signedOut = mount('');
    await resolveLatest([]);
    await act(async () => undefined);
    expect(signedOut.result.current.groupFilesHidden).toBe(false);
  });

  it('shows a new reader no sources until their own list loads', async () => {
    const { result, rerender } = mount(ADMIN);
    await resolveLatest([source('admins-only', true)]);
    expect(result.current.sources.map(({ id }) => id)).toEqual(['admins-only']);

    rerender({ sessionSlug: 'salon', sessionConfig: config(), account: READER });
    expect(result.current).toEqual(expect.objectContaining({ sources: [], loading: true, isAdmin: false }));
    await resolveLatest([source('public')]);
    expect(result.current.sources.map(({ id }) => id)).toEqual(['public']);
  });

  it('checks the replacement Worker’s upload capabilities and sign-in state with the same slug', async () => {
    mockTokenHeld = true;
    jest.mocked(workerAcceptsParticipantLinks).mockResolvedValueOnce(true);
    const { result, rerender } = mount(READER);
    await resolveLatest([]);
    await waitFor(() => expect(result.current.participantsCanAddLinks).toBe(true));
    expect(result.current.postLinksSupported).toBe(true);
    mockTokenHeld = false;
    jest.mocked(workerAcceptsParticipantContext).mockResolvedValueOnce(false);
    jest.mocked(workerReadsPostLinks).mockResolvedValueOnce(false);
    rerender({ sessionSlug: 'salon', sessionConfig: config('https://worker-two.example'), account: READER });
    await resolveLatest([]);
    expect(result.current).toMatchObject({
      participantsCanAdd: false,
      participantsCanAddLinks: false,
      postLinksSupported: false,
      groupFilesHidden: true,
    });
  });

  it('reads the list again from a replaced session Worker', async () => {
    const { result, rerender } = mount(ADMIN);
    await resolveLatest([source('old-worker')]);

    rerender({ sessionSlug: 'salon', sessionConfig: config('https://worker-two.example'), account: ADMIN });
    expect(result.current.sources).toEqual([]);
    await waitFor(() => expect(mockRequests).toHaveLength(2));
  });

  it('keeps the list on screen while the same reader reloads it', async () => {
    const { result } = mount(ADMIN);
    await resolveLatest([source('kept')]);

    act(() => result.current.reload());
    expect(result.current).toEqual(expect.objectContaining({ loading: true, sources: [source('kept')] }));
  });

  it('lists again when a source is added to its own session elsewhere on the page', async () => {
    mount(ADMIN);
    await resolveLatest([]);
    const before = mockRequests.length;

    act(() => announceContextSourcesChanged('another-session'));
    expect(mockRequests).toHaveLength(before);

    act(() => announceContextSourcesChanged(' salon '));
    expect(mockRequests).toHaveLength(before + 1);
    await resolveLatest([source('transcript')]);
  });
});

describe('useSessionContextPrompt', () => {
  it('clears the previous reader text as soon as the reader changes', async () => {
    const { result, rerender } = renderHook(
      (props: HookProps) => useSessionContextPrompt({ ...props, totalChars: 4000 }),
      {
        initialProps: { sessionSlug: 'salon', sessionConfig: config(), account: ADMIN },
      },
    );
    await resolveLatest([source('admins-only', true)]);
    await waitFor(() => expect(result.current.text).toContain(`as read by ${ADMIN}`));

    rerender({ sessionSlug: 'salon', sessionConfig: config(), account: READER });
    expect(result.current.text).not.toContain('admins-only');
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.text).not.toContain('admins-only');
  });
});

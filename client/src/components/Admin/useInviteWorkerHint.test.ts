import { act, renderHook, waitFor } from '@testing-library/react';
import { sessionRegistryReadsPort } from '../../domains/sessions/registry/sessionRegistryReadPorts';
import {
  KNOWN_SESSIONS,
  directorySessionConfig,
  rememberDirectorySession,
} from '../../utilities/session/knownSessionsFile';
import { useInviteWorkerHint } from './useInviteWorkerHint';

const worker = 'https://reading.team.workers.dev';
const sessionId = '0x' + 'ab'.repeat(16);
const target = { workerUrl: worker, sessionId, sessionSlug: 'reading-circle' };
const lookup = jest.fn();
const response = (body: unknown, status = 200) => ({ status, json: async () => body });
const originalFetch = global.fetch;
const originalSetting = process.env.REACT_APP_CE_SESSION_DIRECTORY;
const originalPublicUrl = process.env.PUBLIC_URL;

beforeEach(() => {
  global.fetch = lookup.mockReset();
  process.env.REACT_APP_CE_SESSION_DIRECTORY = 'true';
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
  if (originalPublicUrl === undefined) delete process.env.PUBLIC_URL;
  else process.env.PUBLIC_URL = originalPublicUrl;
  if (originalSetting === undefined) delete process.env.REACT_APP_CE_SESSION_DIRECTORY;
  else process.env.REACT_APP_CE_SESSION_DIRECTORY = originalSetting;
});

it('matches bundled links by name, session ID and Worker, including UUIDs and trailing slashes', () => {
  const [sessionSlug, entry] = Object.entries(KNOWN_SESSIONS)[0];
  const uuid = entry.sessionId.slice(2).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  const pinned = { sessionSlug, sessionId: uuid, workerUrl: entry.worker + '/' };
  const view = renderHook((input) => useInviteWorkerHint(input, {}), { initialProps: pinned });
  expect(view.result.current).toBe('');
  view.rerender({ ...pinned, sessionId });
  expect(view.result.current).toBe(pinned.workerUrl);
  view.rerender({ ...pinned, workerUrl: worker });
  expect(view.result.current).toBe(worker);
  expect(lookup).not.toHaveBeenCalled();
});

it.each(['off', undefined])('never sends unknown or opted-out names to the directory (%s)', (sessionDirectory) => {
  const view = renderHook(() => useInviteWorkerHint(target, { sessionDirectory }));
  expect(view.result.current).toBe(worker);
  expect(lookup).not.toHaveBeenCalled();
});

it.each(['session ID', 'registry session', 'subpath'])(
  'keeps the Worker when a %s bypasses name lookup',
  async (route) => {
    if (route === 'subpath') process.env.PUBLIC_URL = '/ce/';
    if (route === 'registry session')
      jest.spyOn(sessionRegistryReadsPort, 'getSessionConfig').mockReturnValue({ slug: target.sessionSlug });
    const sessionSlug = route === 'session ID' ? 'a'.repeat(32) : target.sessionSlug;
    lookup.mockResolvedValueOnce(response({ worker, sessionId }));
    const view = renderHook(() => useInviteWorkerHint({ ...target, sessionSlug }, { sessionDirectory: 'link' }));
    await act(async () => {});
    expect(view.result.current).toBe(worker);
    expect(lookup).not.toHaveBeenCalled();
  },
);

it('keeps the full address without a configured directory', () => {
  process.env.REACT_APP_CE_SESSION_DIRECTORY = 'false';
  const view = renderHook(() => useInviteWorkerHint(target, { sessionDirectory: 'link' }));
  expect(view.result.current).toBe(worker);
  expect(lookup).not.toHaveBeenCalled();
});

it('keeps an explicit target when this tab remembers a different session for the name', async () => {
  const sessionSlug = 'different-circle';
  rememberDirectorySession(sessionSlug, { worker, sessionId: '0x' + 'cd'.repeat(16) });
  lookup.mockResolvedValueOnce(response({ worker, sessionId }));
  const view = renderHook(() => useInviteWorkerHint({ ...target, sessionSlug }, { sessionDirectory: 'link' }));
  await act(async () => {});
  expect(view.result.current).toBe(worker);
});

it.each([
  response({ worker, sessionId: '0x' + 'cd'.repeat(16) }),
  response({ worker: 'https://other.team.workers.dev', sessionId }),
  response({ worker, sessionId, unexpected: true }),
  response(null, 404),
  response(null, 503),
  new Error('offline'),
])('keeps the full address if the name cannot be confirmed (case %#)', async (reply) => {
  if (reply instanceof Error) lookup.mockRejectedValueOnce(reply);
  else lookup.mockResolvedValueOnce(reply);
  const { result } = renderHook(() => useInviteWorkerHint(target, { sessionDirectory: 'link' }));
  await act(async () => {});
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(result.current).toBe(worker);
  expect(directorySessionConfig(target.sessionSlug)).toBeNull();
});

it('copies a full URL until the check resolves and ignores replies for a previous session', async () => {
  let finish!: (value: unknown) => void;
  lookup
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(response({ worker, sessionId }));
  const view = renderHook((input) => useInviteWorkerHint(input, { sessionDirectory: 'listed' }), {
    initialProps: target,
  });
  expect(view.result.current).toBe(worker);
  const next = { ...target, sessionSlug: 'other-circle' };
  view.rerender(next);
  expect(lookup.mock.calls[0][1].signal.aborted).toBe(true);
  await waitFor(() => expect(view.result.current).toBe(''));
  await act(async () => finish(response({ worker, sessionId })));
  expect(view.result.current).toBe('');
  view.rerender({ ...next, sessionId: '' });
  expect(view.result.current).toBe(worker);
  expect(lookup).toHaveBeenCalledTimes(2);
});

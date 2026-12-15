import { directorySlug, lookupDirectory, registerSessionLink } from './sessionDirectory';
import { isKnownSessionWorker } from './knownSessionsFile';
import { resolveMainSiteSessionRouteForRender } from '../../components/MainSite/workerCanonicalRouteResolution';

const slug = 'paths-in-town';
const worker = 'https://ce-town-hall.organiser.workers.dev';
const sessionId = '0x' + 'ab'.repeat(16);
const reply = (body: unknown, status = 200) => ({ status, ok: status === 200, json: async () => body }) as Response;

test('looks up just the address on a clean link, never invite, explicit Worker or built-in links', () => {
  expect(directorySlug('/session/paths-in-town', '?joinGroup=group&src=visit')).toBe(slug);
  for (const path of [
    '/session/demo-interview',
    '/session/new',
    '/session/coevcon',
    '/session/bad%20slug',
    '/session/general',
  ]) {
    expect(directorySlug(path, '')).toBe('');
  }
  expect(directorySlug('/session/paths-in-town', '?worker=https://other.example')).toBe('');
});
test('distinguishes an unused name from a failed lookup or invalid registry data', async () => {
  expect(await lookupDirectory('missing', async () => reply(null, 404))).toBeNull();
  await expect(lookupDirectory('missing', async () => reply(null, 503))).rejects.toThrow();
  await expect(lookupDirectory('missing', async () => reply({ worker, sessionId: 'wrong' }))).rejects.toThrow();
  await expect(
    lookupDirectory('missing', async () => reply({ worker: 'http://localhost', sessionId })),
  ).rejects.toThrow();
});
test('pins the exact identity for a first visit and verifies Create readback', async () => {
  const transport = jest.fn(async (_url: RequestInfo | URL, _options?: RequestInit) => reply({ worker, sessionId }));
  const found = await lookupDirectory(slug, transport);
  expect(found).toMatchObject({ worker, sessionId });
  expect(isKnownSessionWorker({ workerUrl: worker, sessionSlug: slug })).toBe(true);
  const route = resolveMainSiteSessionRouteForRender({
    sessionTokenRaw: slug,
    searchStr: '',
    controller: { hasVerifiedRoute: () => false } as never,
    resolveSessionSlugFromPathToken: (token) => token,
    resolveStandardSessionRoute: jest.fn(),
  });
  expect(route).toMatchObject({ kind: 'bootstrap', workerOrigin: worker, expectedSessionId: sessionId });
  const settlement = { slug, workerUrl: worker, sessionId };
  const bad = async () => reply({ worker, sessionId: '0x' + 'cd'.repeat(16) });
  await expect(registerSessionLink(settlement, bad)).rejects.toThrow();
  await registerSessionLink(settlement, transport);
  expect(transport).toHaveBeenCalledWith(
    '/session-directory/v1/sessions/' + slug,
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ worker, sessionId }),
      credentials: 'omit',
      redirect: 'error',
    }),
  );
});

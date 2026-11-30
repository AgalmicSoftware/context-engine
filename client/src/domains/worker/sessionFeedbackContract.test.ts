/** @jest-environment node */
// The page's feedback calls, run through the whole Session Worker: its routing, its sign-in, its storage. What
// the page sends is what the Worker takes, what the Worker refuses with is what the page shows, and an admin's
// read and deletes reach the routes the Worker has. Either side changing a path, a field or how the session is
// named fails here.
import { Wallet } from 'ethers';
import { presentFixture } from '../../utilities/web3/web3.testUtils';
import { sessionWorkerFixture, signedRequestFixture } from './workerContractFixtures.testUtils';
import type { FeedbackDraft } from './sessionFeedbackPorts';

import {
  SESSION_ID,
  SLUG,
  createSessionEnv,
  fetchWorker,
  login,
  makeRequest,
  signedAdminRequest,
} from '../../../../workers/sessionCorsWorker/sessionWorkerRuntimeFixture.mjs';
import { FEEDBACK_LIMITS } from '../../../../workers/sessionCorsWorker/sessionFeedbackRoute.js';
import { FEATURES } from '../../../../workers/sessionCorsWorker/workerCapabilities.js';
import {
  FEEDBACK_FEATURE,
  FEEDBACK_TEXT_MAX,
  deleteFeedback,
  feedbackView,
  listFeedback,
  sendFeedback,
} from './sessionFeedbackPorts';
import { getCorsProxyUrlOrThrow } from '../../utilities/worker/corsProxy';
import { postSignedAdminWorkerRequest } from '../../utilities/worker/signedAdminWorkerRequest';
import { fetchWorkerWithAuth } from '../../utilities/worker/workerAuth';

jest.mock('../../utilities/worker/corsProxy', () => ({ getCorsProxyUrlOrThrow: jest.fn() }));
jest.mock('../../utilities/worker/workerAuth', () => ({
  fetchWorkerWithAuth: jest.fn(),
  buildSignedAdminActionAuth: jest.fn(),
}));
jest.mock('../../utilities/worker/signedAdminWorkerRequest', () => ({ postSignedAdminWorkerRequest: jest.fn() }));

const WORKER = 'https://worker.example';
const draft = (extra: Partial<FeedbackDraft> = {}): FeedbackDraft => ({
  text: 'The map was hard to read.',
  view: 'questions',
  theme: 'civic',
  screen: 'phone',
  ...extra,
});

// One Worker and the page's three ways of reaching it: a plain request, one with a sign-in, and a signed admin
// action. Each hands the page's own address and body to the Worker unchanged.
const connect = ({
  pinned = true,
  configOverrides,
}: {
  pinned?: boolean;
  configOverrides?: NonNullable<Parameters<typeof createSessionEnv>[0]>['configOverrides'];
} = {}) => {
  const { admin, env } = sessionWorkerFixture(createSessionEnv({ configOverrides }));
  // The fixture signs as ethers 6 does; the client's ethers names the same call differently.
  admin.signTypedData ||= presentFixture(admin._signTypedData).bind(admin);
  // A Worker that serves many sessions knows which one only from the request.
  if (!pinned) delete env.DEFAULT_SESSION_SLUG;
  const state = { token: '' };
  const toWorker = (url: Parameters<typeof fetch>[0], init: RequestInit = {}, token = '') => {
    const { pathname, search, origin } = new URL(String(url));
    expect(origin).toBe(WORKER);
    return fetchWorker(
      makeRequest(`${pathname}${search}`, {
        method: init.method,
        token,
        ...(init.body === undefined ? {} : { body: JSON.parse(String(init.body)) }),
      }),
      env,
    );
  };
  jest.mocked(getCorsProxyUrlOrThrow).mockResolvedValue(WORKER);
  global.fetch = jest.fn((url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => toWorker(url, init));
  jest.mocked(fetchWorkerWithAuth).mockImplementation((url, init) => toWorker(url, init, state.token));
  jest.mocked(signedRequestFixture(postSignedAdminWorkerRequest)).mockImplementation(async ({ action, path, body }) => {
    expect(path).toBe(`/admin/${action}`);
    const { sessionId, ...rest } = presentFixture(body);
    expect(sessionId).toBe(SESSION_ID);
    const answer = await signedAdminRequest({ env, wallet: admin, action, body: rest });
    if (answer.status !== 200) throw new Error(answer.body.error || `Refused (${answer.status}).`);
    return { data: answer.body };
  });
  const signIn = async (wallet = admin) => {
    state.token = await login({ env, wallet });
  };
  const person = (account = '') => ({ sessionSlug: SLUG, sessionConfig: { slug: SLUG }, account });
  const adminOf = {
    workerOrigin: WORKER,
    sessionSlug: SLUG,
    sessionConfig: { slug: SLUG },
    sessionIdHex: SESSION_ID,
    account: admin.address,
    chainId: 1,
  };
  return { admin, state, signIn, person, adminOf };
};

describe('feedback: the page and the Session Worker agree', () => {
  afterEach(() => {
    jest.resetAllMocks();
  });

  it('names the feature and the limits the same way', () => {
    expect(FEATURES).toContain(FEEDBACK_FEATURE);
    expect(FEEDBACK_LIMITS).toMatchObject({ textChars: FEEDBACK_TEXT_MAX });
  });

  it('takes a visitor’s message on a Worker that serves many sessions, and an admin reads it back', async () => {
    const worker = connect({ pinned: false });
    await sendFeedback(draft({ view: feedbackView('results:debateAtlas'), appRelease: '0.9.8' }), worker.person());
    await sendFeedback(draft({ text: 'x'.repeat(FEEDBACK_TEXT_MAX), screen: 'desktop' }), worker.person());
    // The names the two session pages give for the open view, and an address that must never be one.
    const views = ['questions', 'agent:polis', 'https://x.example/session/s?joinGroup=g#groupInvite=i'];
    for (const view of views) {
      await sendFeedback(draft({ view: feedbackView(view), theme: 'classic-95', screen: 'tablet' }), worker.person());
    }
    expect(fetchWorkerWithAuth).not.toHaveBeenCalled();

    await worker.signIn();
    const messages = await listFeedback(worker.adminOf);
    expect(messages).toHaveLength(5);
    // Newest first, each as the page's reader expects it.
    expect(messages.at(-1)).toMatchObject({
      text: 'The map was hard to read.',
      view: 'results:debateAtlas',
      theme: 'civic',
      screen: 'phone',
      appRelease: '0.9.8',
      signedIn: false,
    });
    expect(presentFixture(messages.at(-1)).workerRelease).toEqual(expect.any(String));
    // What was an address arrives as letters only: no path, query or fragment survives.
    expect(messages[0].view).toBe('https:xexamplesessionsjoinGroupggroupInvitei');
    expect(messages.every((message) => message.id && !Number.isNaN(Date.parse(message.createdAt)))).toBe(true);
  });

  it('takes a signed-in person’s message with their sign-in, and never says who sent it', async () => {
    const worker = connect();
    await worker.signIn();
    await sendFeedback(draft({ text: 'Anonymous, though signed in.' }), worker.person(worker.admin.address));
    expect(global.fetch).not.toHaveBeenCalled();
    const [anonymous] = await listFeedback(worker.adminOf);
    expect(anonymous).toMatchObject({ text: 'Anonymous, though signed in.', signedIn: true });
    expect(JSON.stringify(anonymous).toLowerCase()).not.toContain(worker.admin.address.toLowerCase());
  });

  it('sends as a visitor when the Worker won’t take the sign-in', async () => {
    const worker = connect();
    worker.state.token = 'not-a-token';
    await sendFeedback(draft({ text: 'My sign-in is broken.' }), worker.person(worker.admin.address));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await worker.signIn();
    expect(await listFeedback(worker.adminOf)).toEqual([
      expect.objectContaining({ text: 'My sign-in is broken.', signedIn: false }),
    ]);
  });

  it('shows the Worker’s own words when it refuses: the box turned off, the daily limit', async () => {
    const off = connect({ configOverrides: { feedbackEnabled: false } });
    await expect(sendFeedback(draft(), off.person())).rejects.toThrow('This session isn’t taking feedback.');
    const limited = connect();
    for (let sent = 0; sent < FEEDBACK_LIMITS.perPersonPerDay; sent += 1) {
      await sendFeedback(draft(), limited.person());
    }
    await expect(sendFeedback(draft(), limited.person())).rejects.toThrow(
      'You’ve sent 5 today. Thanks! Try again tomorrow.',
    );
  });

  it('lets only a full admin read, and deletes one message or all those read with one signature each', async () => {
    const worker = connect();
    for (const text of ['first', 'second', 'third']) await sendFeedback(draft({ text }), worker.person());
    // Someone else's sign-in reads nothing, in the Worker's words.
    await worker.signIn(Wallet.createRandom());
    await expect(listFeedback(worker.adminOf)).rejects.toThrow('Only the session’s admins can read feedback.');

    await worker.signIn();
    const listed = await listFeedback(worker.adminOf);
    expect(listed.map((message) => message.text)).toEqual(['third', 'second', 'first']);
    expect(postSignedAdminWorkerRequest).not.toHaveBeenCalled();

    await deleteFeedback(worker.adminOf, { ids: [listed[1].id] });
    expect((await listFeedback(worker.adminOf)).map((message) => message.text)).toEqual(['third', 'first']);

    // One that arrives after the read survives "all": everything up to the newest one read goes.
    await sendFeedback(draft({ text: 'arrived since' }), worker.person());
    await deleteFeedback(worker.adminOf, { through: listed[0].id });
    expect((await listFeedback(worker.adminOf)).map((message) => message.text)).toEqual(['arrived since']);
    expect(postSignedAdminWorkerRequest).toHaveBeenCalledTimes(2);
  });
});

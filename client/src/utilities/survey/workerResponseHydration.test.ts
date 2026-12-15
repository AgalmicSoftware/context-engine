import { mergeWorkerCanonicalQuestionMetadata } from '../../domains/surveys/workerCanonicalMetadataHydrationPort';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../session/sessionModeProfile.js';
import { resolveWorkerCanonicalCacheIdentity } from './workerCanonicalCacheIdentity';
import {
  loadWorkerResponses,
  mergeWorkerQuestionResponses,
  mergeWorkerUserResponses,
  RESPONSE_BATCH_CONCURRENCY,
  RESPONSE_LIST_PAGE_SIZE,
  SIGNED_IN_READ_LIMIT_MS,
} from './workerResponseHydration.js';
import { hydrateWorkerCanonicalResponses, resolveWorkerResponseHydrationRun } from './workerResponseHydrationRuntime';
import { WorkerSignInNeededError } from '../worker/workerAuth';

const SESSION_ID = `0x${'5'.repeat(32)}`;
const WORKER_URL = 'https://demo-sh-worker.example.test';
const workerConfig = {
  slug: 'demo-sh',
  sessionId: SESSION_ID,
  corsWorkerUrl: `${WORKER_URL}/`,
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
  storageProfile: {
    backend: 'cloudflare',
    resources: {
      questions: 'active',
      surveys: 'active',
      responses: 'active',
    },
    payloadAccessControl: {
      gate: 'role_gate',
      encryption: 'worker_envelope',
      mode: 'worker_sbt_gate',
    },
  },
};

describe('workerCanonicalResponseHydration', () => {
  // A Worker lists what it is asked for up to its own most a page: 500 now, 100 before that.
  const listingOf = (total: number, workerMost: number) =>
    jest.fn(async ({ cursor, limit }: any) => {
      const start = Number(cursor || 0);
      const end = Math.min(total, start + Math.min(limit, workerMost));
      return {
        items: Array.from({ length: end - start }, (_, i) => ({
          storageRef: { id: `ref-${start + i}` },
          metadata: { responder: 'participant' },
        })),
        cursor: String(end),
        listComplete: end >= total,
      };
    });
  const readAnswer = async () =>
    new Response(
      JSON.stringify({ sessionSlug: 'demo-sh', sessionId: SESSION_ID, questionId: 'q1', answer: { value: 'answer' } }),
    );

  it.each([
    ['a Worker that lists 500 a page', 500, 3],
    ['an older Worker that lists 100 a page', 100, 13],
  ])('lists 1,240 answers from %s in %i requests', async (_label, workerMost, requests) => {
    const listPage = listingOf(1240, workerMost);
    const onPartial = jest.fn();
    const rows = await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: workerConfig, onPartial },
      { listSessionStorageRefsPage: listPage, readSessionStorageBlob: readAnswer },
    );
    expect(rows).toHaveLength(1240);
    expect(listPage).toHaveBeenCalledTimes(requests);
    expect(listPage.mock.calls.every(([options]) => options.limit === RESPONSE_LIST_PAGE_SIZE)).toBe(true);
    expect(onPartial).not.toHaveBeenCalled();
  });

  it.each([
    [500, 20],
    [100, 100],
  ])('returns a flagged partial result for a 12,000-row listing, %i a page', async (workerMost, requests) => {
    const onPartial = jest.fn();
    const listPage = listingOf(12000, workerMost);
    const rows = await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: workerConfig, onPartial },
      { listSessionStorageRefsPage: listPage, readSessionStorageBlob: readAnswer },
    );
    expect(rows).toHaveLength(10000);
    expect(onPartial).toHaveBeenCalledTimes(1);
    expect(onPartial).toHaveBeenCalledWith('10000');
    expect(listPage).toHaveBeenCalledTimes(requests);
  });

  it.each([
    [250, 1],
    [500, 1],
    [250, 4],
  ])('indexes %i answers each for %i participants once on replay', (size, people) => {
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig: workerConfig, sessionSlug: 'demo-sh' });
    const rows = Array.from({ length: size * people }, (_, i) => ({
      responder: 'Participant' + Math.floor(i / size),
      questionId: 'Q' + (i % size),
      timestamp: i + 1,
      storageRefId: 'ref-' + i,
      response: { answer: { value: 'A' } },
    }));
    const get = (cache: Record<string, unknown>, person = 0) =>
      (cache['participant' + person] as { worker: { data: { questionResponses: typeof rows } } }).worker.data
        .questionResponses;
    const initial = mergeWorkerUserResponses({}, rows, identity);
    const before = get(initial);
    // Count cache key reads instead of timing work under Jest.
    let visits = 0;
    for (let person = 0; person < people; person++) {
      get(initial, person).forEach((entry) => {
        const id = entry.questionId;
        Object.defineProperty(entry, 'questionId', {
          get: () => {
            visits += 1;
            return id;
          },
          enumerable: true,
        });
      });
    }
    const replacement = { ...rows[4], questionId: 'q4', timestamp: 999, storageRefId: 'replacement' };
    const merged = mergeWorkerUserResponses(initial, [replacement, ...rows.slice(1)], identity, new Set(['ref-0']));
    expect(visits).toBeLessThanOrEqual(rows.length * 2);
    for (let person = 1; person < people; person++) {
      expect(get(merged, person)).toEqual(get(initial, person));
    }
    const after = get(merged);
    expect(after).toHaveLength(size - 1);
    expect(after[0]).toBe(before[1]);
    expect(after[3].storageRefId).toBe('replacement');
    expect(before[4].storageRefId).toBe('ref-4');
    expect(after.at(-1)).toBe(before.at(-1));
  });

  it('lists and reads without asking for the passkey when the page loads by itself', async () => {
    const listPage = listingOf(3, 500);
    const readBlob = jest.fn(readAnswer);
    await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: workerConfig, prompt: false },
      { listSessionStorageRefsPage: listPage, readSessionStorageBlob: readBlob },
    );
    expect(listPage.mock.calls.every(([options]) => options.prompt === false)).toBe(true);
    expect(readBlob.mock.calls.every(([options]: any) => options.prompt === false)).toBe(true);
    expect(readBlob).toHaveBeenCalled();
  });

  it('fails closed before storage listing for an incomplete Worker profile', async () => {
    const listSessionStorageRefsPage = jest.fn();

    await expect(
      loadWorkerResponses(
        {
          sessionSlug: 'demo-sh',
          sessionConfig: {
            slug: 'demo-sh',
            sessionModeProfile: { authority: { mode: 'worker_canonical' } },
          },
        },
        { listSessionStorageRefsPage },
      ),
    ).resolves.toEqual([]);

    expect(listSessionStorageRefsPage).not.toHaveBeenCalled();
  });

  it('paginates response refs and trusts Worker-bound responder metadata over payload claims', async () => {
    const listSessionStorageRefsPage = jest
      .fn()
      .mockResolvedValueOnce({
        items: [
          {
            storageRef: { backend: 'cloudflare', id: 'question-ref' },
            metadata: {
              responder: '0x0000000000000000000000000000000000000ABC',
              createdAt: '2026-07-22T12:00:00.000Z',
            },
          },
          {
            storageRef: { backend: 'cloudflare', id: 'legacy-unbound-ref' },
            metadata: { createdAt: '2026-07-22T12:00:00.500Z' },
          },
          {
            storageRef: { backend: 'cloudflare', id: 'wrong-slug-ref' },
            metadata: {
              responder: '0x0000000000000000000000000000000000000ABC',
              createdAt: '2026-07-22T12:00:00.750Z',
            },
          },
        ],
        cursor: 'page-two',
        listComplete: false,
      })
      .mockResolvedValueOnce({
        items: [
          {
            storageRef: { backend: 'cloudflare', id: 'survey-container-ref' },
            metadata: {
              responder: '0x0000000000000000000000000000000000000ABC',
              createdAt: '2026-07-22T12:00:01.000Z',
            },
          },
        ],
        cursor: null,
        listComplete: true,
      });
    const readSessionStorageBlob = jest.fn(async ({ storageRef }: any) =>
      storageRef.id === 'question-ref'
        ? new Response(
            JSON.stringify({
              questionID: 'QUESTION-A',
              responder: '0x0000000000000000000000000000000000000bad',
              answer: { value: true },
              sessionId: SESSION_ID,
              sessionSlug: 'demo-sh',
            }),
            { headers: { 'Content-Type': 'application/json' } },
          )
        : storageRef.id === 'legacy-unbound-ref'
          ? new Response(
              JSON.stringify({
                questionID: 'QUESTION-A',
                responder: '0x0000000000000000000000000000000000000bad',
                answer: { value: false },
                sessionId: `0x${'9'.repeat(32)}`,
                sessionSlug: 'demo-sh',
              }),
              { headers: { 'Content-Type': 'application/json' } },
            )
          : storageRef.id === 'wrong-slug-ref'
            ? new Response(
                JSON.stringify({
                  questionID: 'QUESTION-A',
                  answer: { value: false },
                  sessionId: SESSION_ID,
                  sessionSlug: 'other-session',
                }),
                { headers: { 'Content-Type': 'application/json' } },
              )
            : new Response(
                JSON.stringify({
                  surveyID: 'survey-a',
                  responses: [{ questionID: 'QUESTION-A' }],
                  sessionId: SESSION_ID,
                  sessionSlug: 'demo-sh',
                }),
                { headers: { 'Content-Type': 'application/json' } },
              ),
    );

    const rows = await loadWorkerResponses(
      {
        account: 'gated-account',
        providerLike: 'gated-provider',
        sessionSlug: 'demo-sh',
        sessionConfig: workerConfig,
      },
      { listSessionStorageRefsPage, readSessionStorageBlob },
    );

    expect(listSessionStorageRefsPage).toHaveBeenNthCalledWith(1, {
      sessionSlug: 'demo-sh',
      sessionConfig: workerConfig,
      context: {
        account: 'gated-account',
        providerLike: 'gated-provider',
      },
      workerUrl: WORKER_URL,
      resource: 'responses',
      cursor: null,
      limit: 500,
    });
    expect(listSessionStorageRefsPage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        context: {
          account: 'gated-account',
          providerLike: 'gated-provider',
        },
        cursor: 'page-two',
        limit: 500,
        resource: 'responses',
        workerUrl: WORKER_URL,
      }),
    );
    expect(
      readSessionStorageBlob.mock.calls.every(
        ([options]) =>
          options.context.account === 'gated-account' &&
          options.context.providerLike === 'gated-provider' &&
          options.sessionSlug === 'demo-sh' &&
          options.sessionConfig === workerConfig &&
          options.workerUrl === WORKER_URL,
      ),
    ).toBe(true);
    expect(rows).toEqual([
      expect.objectContaining({
        questionId: 'question-a',
        responder: '0x0000000000000000000000000000000000000abc',
        storageRefId: 'question-ref',
        timestamp: Math.floor(Date.parse('2026-07-22T12:00:00.000Z') / 1000),
      }),
    ]);
  });

  it('does not count an answer whose payload names another session ID', async () => {
    const payloads: Record<string, Record<string, unknown>> = {
      'this-session': { questionID: 'question-a', sessionId: SESSION_ID, sessionSlug: 'demo-sh', answer: 'Agree' },
      'other-session': {
        questionID: 'question-a',
        sessionId: `0x${'9'.repeat(32)}`,
        sessionSlug: 'demo-sh',
        answer: 'Agree',
      },
    };
    const listSessionStorageRefsPage = jest.fn().mockResolvedValue({
      items: Object.keys(payloads).map((id) => ({
        storageRef: { backend: 'cloudflare', id },
        metadata: { responder: `0xresponder-${id}`, createdAt: '2026-07-22T12:00:01.000Z' },
      })),
      listComplete: true,
      cursor: null,
    });
    const readSessionStorageBlob = jest.fn(
      async ({ storageRef }: any) => new Response(JSON.stringify(payloads[storageRef.id])),
    );

    const rows = await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: workerConfig },
      { listSessionStorageRefsPage, readSessionStorageBlob },
    );
    expect(rows.map((row) => row.storageRefId)).toEqual(['this-session']);
  });

  it('reuses cached immutable refs while reading newly submitted edits', async () => {
    const listSessionStorageRefsPage = jest.fn().mockResolvedValue({
      items: ['cached', 'edited'].map((id) => ({
        storageRef: { backend: 'cloudflare', id },
        metadata: { responder: 'participant', createdAt: '2026-07-22T12:00:01.000Z' },
      })),
      listComplete: true,
      cursor: null,
    });
    const readSessionStorageBlob = jest.fn<Promise<Response>, [Record<string, unknown>]>(
      async () =>
        new Response(
          JSON.stringify({
            questionID: 'question-a',
            sessionId: SESSION_ID,
            sessionSlug: 'demo-sh',
            answer: { value: false },
          }),
        ),
    );
    const rows = await loadWorkerResponses(
      {
        sessionSlug: 'demo-sh',
        sessionConfig: workerConfig,
        cachedStorageRefIds: new Set(['cached']),
      },
      { listSessionStorageRefsPage, readSessionStorageBlob },
    );
    expect(readSessionStorageBlob).toHaveBeenCalledTimes(1);
    expect(readSessionStorageBlob).toHaveBeenCalledWith(
      expect.objectContaining({ storageRef: expect.objectContaining({ id: 'edited' }) }),
    );
    expect(rows).toEqual([
      expect.objectContaining({
        storageRefId: 'edited',
        response: expect.objectContaining({ answer: { value: false } }),
      }),
    ]);
  });

  it('skips a response with non-text fields instead of failing the whole load', async () => {
    // JSON can carry an object whose text conversion throws.
    const hostile = () => JSON.parse('{"toString":1}');
    const payloads: Record<string, Record<string, unknown>> = {
      good: { questionID: 'question-a', sessionId: SESSION_ID, sessionSlug: 'demo-sh', answer: { value: true } },
      badSlug: { questionID: 'question-a', sessionId: SESSION_ID, sessionSlug: hostile(), answer: { value: true } },
      badQuestion: { questionID: hostile(), sessionId: SESSION_ID, sessionSlug: 'demo-sh', answer: { value: true } },
      badPrompt: {
        questionID: 'question-b',
        sessionId: SESSION_ID,
        sessionSlug: 'demo-sh',
        prompt: hostile(),
        type: hostile(),
        answer: { value: true },
      },
    };
    const listSessionStorageRefsPage = jest.fn().mockResolvedValue({
      items: Object.keys(payloads).map((id) => ({
        storageRef: { backend: 'cloudflare', id },
        metadata: { responder: `0xresponder-${id}`, createdAt: '2026-07-22T12:00:01.000Z' },
      })),
      listComplete: true,
      cursor: null,
    });
    const readSessionStorageBlob = jest.fn(
      async ({ storageRef }: any) => ({ json: async () => payloads[storageRef.id] }) as Response,
    );

    const rows = await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: workerConfig },
      { listSessionStorageRefsPage, readSessionStorageBlob },
    );
    expect(rows.map((row) => row.storageRefId)).toEqual(['good', 'badPrompt']);

    // Its prompt and type are not text, so it adds an answer but no placeholder question.
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig: workerConfig, sessionSlug: 'demo-sh' });
    const merged = mergeWorkerQuestionResponses({}, rows, 'demo-sh', identity) as any;
    expect(merged.worker.questions['question-b']).toBeUndefined();
    expect(Object.keys(merged.worker.questionResponses['question-b'])).toEqual(['0xresponder-badprompt']);
  });

  it('fails closed on a repeated incomplete-page cursor', async () => {
    const listSessionStorageRefsPage = jest.fn().mockResolvedValue({
      items: [],
      cursor: 'same-cursor',
      listComplete: false,
    });

    await expect(
      loadWorkerResponses({ sessionSlug: 'demo-sh', sessionConfig: workerConfig }, { listSessionStorageRefsPage }),
    ).rejects.toThrow('invalid cursor');
  });

  it('reuses untouched responder maps on replay and copies only the updated bucket', () => {
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig: workerConfig, sessionSlug: 'demo-sh' });
    const rows = Array.from({ length: 100 }, (_, i) => ({
      questionId: 'q',
      responder: 'p' + i,
      timestamp: i + 1,
      response: { answer: i },
      storageRefId: 'r' + i,
    }));
    type Cache = { worker: { questionResponses: Record<string, Record<string, unknown>> } };
    const original = mergeWorkerQuestionResponses({}, rows, 'demo-sh', identity) as Cache;
    let enumerations = 0;
    const bucket = new Proxy(Object.freeze(original.worker.questionResponses.q), {
      ownKeys(target) {
        enumerations += 1;
        return Reflect.ownKeys(target);
      },
    });
    original.worker.questionResponses.q = bucket;
    const replayed = mergeWorkerQuestionResponses(original, rows, 'demo-sh', identity) as Cache;
    expect(replayed.worker.questionResponses.q).toBe(bucket);
    expect(enumerations).toBe(0);
    const edit = { ...rows[0], response: { answer: 42 }, timestamp: 3000, storageRefId: 'edit' };
    const updated = mergeWorkerQuestionResponses(original, [edit, ...rows], 'demo-sh', identity) as Cache;
    expect(updated.worker.questionResponses.q.p0).toEqual(edit.response);
    expect(enumerations).toBe(1);
    expect(Object.keys(updated.worker.questionResponses.q)).toHaveLength(rows.length);
    expect(bucket.p0).toEqual({ answer: 0 });
  });

  it('keeps known question metadata when a response payload claims another prompt or type', () => {
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig: workerConfig, sessionSlug: 'demo-sh' });
    const empty = mergeWorkerQuestionResponses({}, [], 'demo-sh', identity) as any;
    const canonical = { id: 'question-a', prompt: 'Canonical prompt', type: 'binary' };
    empty.worker.questions = { 'question-a': canonical };

    const merged = mergeWorkerQuestionResponses(
      empty,
      [
        {
          questionId: 'question-a',
          responder: '0xresponder',
          response: { questionID: 'question-a', prompt: 'Spoofed headline', type: 'freeform', answer: { value: 'x' } },
          storageRefId: 'response-a-ref',
          timestamp: 10,
        },
      ],
      'demo-sh',
      identity,
    ) as any;

    expect(merged.worker.questions['question-a']).toEqual(canonical);
  });

  it('replaces same-slug response caches when the exact Worker authority changes to an empty session', () => {
    const identityA = resolveWorkerCanonicalCacheIdentity({
      sessionConfig: workerConfig,
      sessionSlug: 'demo-sh',
    });
    const replacementConfig = {
      ...workerConfig,
      sessionId: `0x${'8'.repeat(32)}`,
      corsWorkerUrl: 'https://replacement-worker.example.test',
    };
    const identityB = resolveWorkerCanonicalCacheIdentity({
      sessionConfig: replacementConfig,
      sessionSlug: 'demo-sh',
    });
    const rows = [
      {
        questionId: 'question-a',
        responder: '0xresponder',
        response: { questionID: 'question-a', prompt: 'Session A question', answer: true },
        storageRefId: 'response-a-ref',
        timestamp: 10,
      },
    ];
    const questionCacheA = mergeWorkerQuestionResponses(
      {
        '11155420': {
          questionResponses: { registryQuestion: { registryResponder: { answer: true } } },
        },
      },
      rows,
      'demo-sh',
      identityA,
    ) as any;
    const userCacheA = mergeWorkerUserResponses(
      {
        '0xregistry': {
          '11155420': {
            data: { questionResponses: [{ questionId: 'registryQuestion' }] },
          },
        },
      },
      rows,
      identityA,
    ) as any;

    const questionCacheB = mergeWorkerQuestionResponses(questionCacheA, [], 'demo-sh', identityB) as any;
    const userCacheB = mergeWorkerUserResponses(userCacheA, [], identityB) as any;

    expect(questionCacheB.worker.questionResponses).toEqual({});
    expect(questionCacheB.worker.questions).toEqual({});
    expect(questionCacheB.worker.workerCanonicalIdentity).toEqual(identityB);
    expect(questionCacheB['11155420']).toEqual(questionCacheA['11155420']);
    expect(userCacheB['0xresponder']?.worker).toBeUndefined();
    expect(userCacheB['0xregistry']['11155420']).toEqual(userCacheA['0xregistry']['11155420']);
  });
});

it('finishes own-answer pagination beyond the public cap and reads only returned own payloads', async () => {
  let pageCount = 0;
  const readBlob = jest.fn(
    async () =>
      new Response(
        JSON.stringify({
          sessionSlug: 'demo-sh',
          sessionId: SESSION_ID,
          questionID: 'q1',
          answer: { value: 'latest' },
        }),
      ),
  );
  const rows = await loadWorkerResponses(
    { sessionSlug: 'demo-sh', sessionConfig: workerConfig, account: '0xabc', ownResponses: true },
    {
      listSessionStorageRefsPage: async (options) => {
        expect(options.ownResponses).toEqual({ account: '0xabc', sessionId: SESSION_ID });
        pageCount += 1;
        return {
          items:
            pageCount === 120
              ? [{ storageRef: { id: 'ref-own' }, metadata: { responder: '0xabc', createdAt: '2026-01-01T00:00:00Z' } }]
              : [],
          cursor: pageCount < 120 ? String(pageCount) : null,
          listComplete: pageCount === 120,
        };
      },
      readSessionStorageBlob: readBlob,
    },
  );
  expect(pageCount).toBe(120);
  expect(readBlob).toHaveBeenCalledTimes(1);
  expect(rows[0].response.answer).toEqual({ value: 'latest' });
});

it("leaves out one's own answer stamped for another session and loads the rest", async () => {
  const payloads: Record<string, Record<string, unknown>> = {
    mine: { sessionSlug: 'demo-sh', sessionId: SESSION_ID, questionID: 'q1', answer: { value: 'here' } },
    'other-id': { sessionSlug: 'demo-sh', sessionId: `0x${'9'.repeat(32)}`, questionID: 'q2', answer: { value: 'x' } },
    'other-link': { sessionSlug: 'rxc-test', sessionId: SESSION_ID, questionID: 'q3', answer: { value: 'y' } },
  };
  const deps = {
    listSessionStorageRefsPage: async () => ({
      items: Object.keys(payloads).map((id) => ({
        storageRef: { id },
        metadata: { responder: '0xabc', createdAt: '2026-01-01T00:00:00Z' },
      })),
      cursor: null,
      listComplete: true,
    }),
    readSessionStorageBlob: async ({ storageRef }: any) => new Response(JSON.stringify(payloads[storageRef.id])),
  };
  const onOtherSession = jest.fn();
  const rows = await loadWorkerResponses(
    { sessionSlug: 'demo-sh', sessionConfig: workerConfig, account: '0xabc', ownResponses: true, onOtherSession },
    deps,
  );
  expect(rows.map((row) => row.storageRefId)).toEqual(['mine']);
  // Each one left out is reported, so the page can say so.
  expect(onOtherSession).toHaveBeenCalledTimes(2);
  // Results leave such an answer out too, and say nothing: it is somebody's stray, not the reader's own.
  onOtherSession.mockClear();
  await loadWorkerResponses({ sessionSlug: 'demo-sh', sessionConfig: workerConfig, onOtherSession }, deps);
  expect(onOtherSession).not.toHaveBeenCalled();
});

it('never considers repeated cursors or malformed own payloads a complete empty history', async () => {
  const options = { sessionSlug: 'demo-sh', sessionConfig: workerConfig, account: '0xabc', ownResponses: true };
  await expect(
    loadWorkerResponses(options, {
      listSessionStorageRefsPage: async () => ({ items: [], cursor: 'repeated', listComplete: false }),
    }),
  ).rejects.toThrow('invalid cursor');
  await expect(
    loadWorkerResponses(options, {
      listSessionStorageRefsPage: async () => ({
        items: [{ storageRef: { id: 'ref-own' }, metadata: { responder: '0xabc' } }],
        cursor: null,
        listComplete: true,
      }),
      readSessionStorageBlob: async () => new Response('invalid json'),
    }),
  ).rejects.toThrow('could not be read');
});

// A capped listing leaves a continuation, so repeated refreshes of a large
// session eventually load every row instead of rereading the same prefix.
// The cap counts pages, so one row per page keeps this fast.
describe('capped Worker response listings', () => {
  const ROWS = 120;
  const createLargeSession = () => {
    let failCursor = '';
    let total = ROWS;
    const listPage = jest.fn(async ({ cursor }: any) => {
      if (cursor && cursor === failCursor) throw new Error('Expired cursor');
      const start = Number(cursor || 0);
      return {
        items: [
          {
            storageRef: { id: `ref-${start}` },
            metadata: { responder: `participant-${start}`, createdAt: '2026-10-01T00:00:00.000Z' },
          },
        ],
        cursor: String(start + 1),
        listComplete: start + 1 >= total,
      };
    });
    const readBlob = async ({ storageRef }: any) =>
      new Response(
        JSON.stringify({
          sessionSlug: 'demo-sh',
          sessionId: SESSION_ID,
          questionId: 'q1',
          answer: { value: storageRef.id },
        }),
      );
    let questions: any = {};
    let users: any = {};
    const markReady = jest.fn();
    const refresh = () =>
      hydrateWorkerCanonicalResponses({
        sessionSlug: 'demo-sh',
        sessionConfig: workerConfig,
        run: resolveWorkerResponseHydrationRun({ sessionConfig: workerConfig, sessionSlug: 'demo-sh' })!,
        loadWorkerResponses: (options) =>
          loadWorkerResponses(options, { listSessionStorageRefsPage: listPage, readSessionStorageBlob: readBlob }),
        getAccount: () => '',
        getProviderLike: () => null,
        getCurrentSessionConfig: () => workerConfig,
        shouldAbort: () => false,
        markLoading: () => {},
        markReady,
        createPersistenceError: (message) => new Error(message),
        updateQuestionsCacheAtomic: async (update) => {
          questions = update(questions);
          return true;
        },
        updateUserCacheAtomic: async (update) => {
          users = update(users);
          return true;
        },
      });
    return {
      refresh,
      listPage,
      markReady,
      failAt: (cursor: string) => {
        failCursor = cursor;
      },
      shrinkTo: (rows: number) => {
        total = rows;
      },
      answered: () => Object.keys(questions.worker.questionResponses.q1 || {}).length,
      node: () => questions.worker,
    };
  };

  it('continues each refresh where the capped one stopped until every row is loaded', async () => {
    const session = createLargeSession();
    await session.refresh();
    expect(session.answered()).toBe(100);
    expect(session.node().workerResponseListCursor).toBe('100');
    expect(session.markReady).toHaveBeenLastCalledWith(true);

    await session.refresh();
    expect(session.listPage).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: '119' }));
    // The resumed listing returned only the tail; rows from the first run stay.
    expect(session.answered()).toBe(ROWS);
    expect(session.node().workerResponseListCursor).toBeUndefined();
    expect(session.node().workerResponseHydrationStatus).toBe('partial');
    // A report that can't be shown during the next load still knows the session is over the limit.
    expect(session.node().workerResponseOverReadLimit).toBe(true);
  });

  it('stops calling a session over the read limit once one load reads it whole', async () => {
    const session = createLargeSession();
    await session.refresh();
    expect(session.node().workerResponseOverReadLimit).toBe(true);
    session.shrinkTo(50);
    // The continuation still counts as partial; the next load from the first page is whole.
    await session.refresh();
    await session.refresh();
    expect(session.node().workerResponseHydrationStatus).toBe('complete');
    expect(session.node().workerResponseOverReadLimit).toBe(false);
  });

  it('restarts from the first page after a continuation fails', async () => {
    const session = createLargeSession();
    await session.refresh();
    session.failAt('100');
    await expect(session.refresh()).rejects.toThrow('Expired cursor');
    expect(session.node().workerResponseListCursor).toBeUndefined();
    session.failAt('');
    session.listPage.mockClear();
    await session.refresh();
    expect(session.listPage).toHaveBeenNthCalledWith(1, expect.objectContaining({ cursor: null }));
  });
});

describe('hidden Worker questions', () => {
  it.each(['hide-first', 'answer-first'])('keeps a question absent after %s', (order) => {
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig: workerConfig, sessionSlug: 'demo-sh' });
    const hide = (cache: unknown) =>
      mergeWorkerCanonicalQuestionMetadata(cache, [{ hidden: true, id: 'q1' }], identity);
    const answer = (cache: unknown) =>
      mergeWorkerQuestionResponses(
        cache,
        [
          {
            questionId: 'q1',
            responder: 'participant',
            storageRefId: 'answer',
            timestamp: 1,
            response: { prompt: 'A hidden question', answer: { value: 'Agree' } },
          },
        ],
        'demo-sh',
        identity,
      );
    const cache = (order === 'hide-first' ? answer(hide(null)) : hide(answer(null))) as any;
    expect(cache.worker.questions.q1).toBeUndefined();
    expect(cache.worker.workerQuestionMetadataTombstones.q1).toBe(true);
    expect(cache.worker.questionResponses.q1.participant).toBeDefined();
  });
});

describe('answers with research material, which the Worker sends only to their author and the admins', () => {
  const ADMIN = `0x${'a'.repeat(40)}`;
  const AUTHOR = `0x${'b'.repeat(40)}`;
  const OTHER = `0x${'c'.repeat(40)}`;
  const adminConfig = { ...workerConfig, adminAddress: ADMIN };
  const listPage = async () => ({
    items: [AUTHOR, OTHER].map((responder) => ({
      storageRef: { id: `ref-${responder}` },
      metadata: { responder, createdAt: '2026-01-01T00:00:00Z' },
    })),
    cursor: null,
    listComplete: true,
  });
  // What the Worker sends: whole when read signed in by the author or an admin, else stripped and marked.
  const workerRead = (reader: string) =>
    jest.fn(async ({ storageRef, preferAnonymous }: Record<string, any>) => {
      const responder = String(storageRef.id).slice(4);
      const whole = preferAnonymous === false && (reader === ADMIN || reader === responder);
      return new Response(
        JSON.stringify({
          sessionSlug: 'demo-sh',
          sessionId: SESSION_ID,
          questionID: 'q1',
          answer: { value: 'Agree' },
          ...(whole
            ? { interviewProvenance: { originalPrediction: { answer: 'Agree' } } }
            : { interviewProvenanceWithheld: true }),
        }),
      );
    });
  const whole = (rows: any[]) =>
    Object.fromEntries(rows.map((row) => [row.responder, !!row.response.interviewProvenance]));

  it.each([
    ['a signed-out visitor', '', {}, { [AUTHOR]: false, [OTHER]: false }],
    ['a participant on Results, for their own answer only', AUTHOR, {}, { [AUTHOR]: true, [OTHER]: false }],
    ['a session admin on Results', ADMIN, {}, { [AUTHOR]: true, [OTHER]: true }],
  ])('%s gets the material where the Worker would send it', async (_who, account, extra, expected) => {
    const readBlob = workerRead(account);
    const rows = await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: adminConfig, account, ...extra },
      { listSessionStorageRefsPage: listPage, readSessionStorageBlob: readBlob },
    );
    expect(whole(rows)).toEqual(expected);
    // Only reads that come back whole go signed in.
    expect(readBlob.mock.calls.filter(([options]) => options.preferAnonymous === false)).toHaveLength(
      Object.values(expected).filter(Boolean).length,
    );
  });

  it('never asks anyone to sign on Results: without a token, it reads signed out and the answers still load', async () => {
    const readBlob = jest.fn(async (options: Record<string, any>) => {
      // No token held: a signed-in read that may not ask fails, as fetchWorkerWithAuth does.
      if (options.preferAnonymous === false) throw new WorkerSignInNeededError();
      return workerRead(ADMIN)(options);
    });
    const rows = await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: adminConfig, account: ADMIN },
      { listSessionStorageRefsPage: listPage, readSessionStorageBlob: readBlob },
    );
    expect(whole(rows)).toEqual({ [AUTHOR]: false, [OTHER]: false });
    expect(rows.every((row) => row.response.interviewProvenanceWithheld === true)).toBe(true);
    const signedIn = readBlob.mock.calls.filter(([options]) => options.preferAnonymous === false);
    expect(signedIn).toHaveLength(2);
    expect(signedIn.every(([options]) => options.prompt === false)).toBe(true);
  });

  it('retries a busy signed-in read signed in, so an admin still gets the research material', async () => {
    let busy = true;
    const readBlob = jest.fn(async (options: Record<string, any>) => {
      if (options.preferAnonymous === false && busy) {
        busy = false;
        throw new Error('Storage read failed (503).');
      }
      return workerRead(ADMIN)(options);
    });
    const rows = await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: adminConfig, account: ADMIN },
      { listSessionStorageRefsPage: listPage, readSessionStorageBlob: readBlob },
    );
    expect(whole(rows)).toEqual({ [AUTHOR]: true, [OTHER]: true });
    expect(readBlob.mock.calls.every(([options]) => options.preferAnonymous === false)).toBe(true);
  });

  it('reads signed out when a signed-in read never settles, so Results never wait forever', async () => {
    jest.useFakeTimers();
    try {
      const readBlob = jest.fn((options: Record<string, any>) =>
        // A silent sign-in that never answers holds the signed-in read open.
        options.preferAnonymous === false ? new Promise<Response>(() => {}) : workerRead('')(options),
      );
      const loading = loadWorkerResponses(
        { sessionSlug: 'demo-sh', sessionConfig: adminConfig, account: ADMIN },
        {
          listSessionStorageRefsPage: listPage,
          readSessionStorageBlob: readBlob,
          readWorkerCapabilities: async () => ({ features: [] }) as any,
        },
      );
      // Both signed-in reads have started and hang; only the limit can end them.
      while (readBlob.mock.calls.length < 2) await jest.advanceTimersByTimeAsync(0);
      await jest.advanceTimersByTimeAsync(SIGNED_IN_READ_LIMIT_MS);
      const rows = await loading;
      expect(whole(rows)).toEqual({ [AUTHOR]: false, [OTHER]: false });
      expect(readBlob.mock.calls.filter(([options]) => options.preferAnonymous === undefined)).toHaveLength(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('pays the signed-in limit once a load, not once a batch', async () => {
    jest.useFakeTimers();
    try {
      const listMany = async () => ({
        // More batches than are read at once, so later batches start after the first ones gave up.
        items: Array.from({ length: (RESPONSE_BATCH_CONCURRENCY + 2) * 100 }, (_, i) => ({
          storageRef: { id: `ref-${i}` },
          metadata: { responder: OTHER, createdAt: '2026-01-01T00:00:00Z' },
        })),
        cursor: null,
        listComplete: true,
      });
      const readBatch = jest.fn(({ ids, preferAnonymous }: Record<string, any>) =>
        preferAnonymous === false
          ? new Promise<unknown[]>(() => {})
          : Promise.resolve(
              ids.map(() => ({ sessionSlug: 'demo-sh', sessionId: SESSION_ID, questionID: 'q1', answer: {} })),
            ),
      );
      let settled = false;
      const loading = loadWorkerResponses(
        { sessionSlug: 'demo-sh', sessionConfig: adminConfig, account: ADMIN },
        {
          listSessionStorageRefsPage: listMany,
          readSessionStorageBatch: readBatch,
          readWorkerCapabilities: async () => ({ features: ['storage_read_batch_v1'] }) as any,
        },
      ).then((rows) => ((settled = true), rows));
      while (!readBatch.mock.calls.length) await jest.advanceTimersByTimeAsync(0);
      await jest.advanceTimersByTimeAsync(SIGNED_IN_READ_LIMIT_MS);
      // The later batches read signed out at once, without waiting out the limit again.
      for (let i = 0; i < 50 && !settled; i += 1) await jest.advanceTimersByTimeAsync(0);
      expect(settled).toBe(true);
      expect(await loading).toHaveLength((RESPONSE_BATCH_CONCURRENCY + 2) * 100);
      expect(readBatch.mock.calls.filter(([options]) => options.preferAnonymous === false)).toHaveLength(
        RESPONSE_BATCH_CONCURRENCY,
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('reads own answers signed in, so ticks restore on a fresh browser', async () => {
    const rows = await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: adminConfig, account: AUTHOR, ownResponses: true },
      {
        listSessionStorageRefsPage: async () => ({ ...(await listPage()), items: [(await listPage()).items[0]] }),
        readSessionStorageBlob: workerRead(AUTHOR),
      },
    );
    expect(whole(rows)).toEqual({ [AUTHOR]: true });
  });

  it("splits a batch: the reader's own answers signed in, the rest as before", async () => {
    const readBatch = jest.fn(async ({ ids, preferAnonymous }: Record<string, any>) =>
      ids.map((id: string) => ({
        sessionSlug: 'demo-sh',
        sessionId: SESSION_ID,
        questionID: 'q1',
        answer: { value: 'Agree' },
        ...(preferAnonymous === false && id === `ref-${AUTHOR}`
          ? { interviewProvenance: { originalPrediction: {} } }
          : { interviewProvenanceWithheld: true }),
      })),
    );
    const rows = await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: adminConfig, account: AUTHOR },
      {
        listSessionStorageRefsPage: listPage,
        readSessionStorageBatch: readBatch,
        readWorkerCapabilities: async () => ({ features: ['storage_read_batch_v1'] }) as any,
      },
    );
    expect(whole(rows)).toEqual({ [AUTHOR]: true, [OTHER]: false });
    expect(readBatch.mock.calls.map(([options]) => [options.ids, options.preferAnonymous])).toEqual([
      [[`ref-${AUTHOR}`], false],
      [[`ref-${OTHER}`], undefined],
    ]);
  });

  it.each([
    ['the signed-out copy lands first', ['stripped', 'whole']],
    ['the signed-in copy lands first', ['whole', 'stripped']],
  ])('both caches keep the whole copy of an answer when %s', (_order, order) => {
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig: adminConfig, sessionSlug: 'demo-sh' });
    // One stored answer as the survey page's full listing (signed out) and the own-answer pass (signed in) read it.
    const copies: Record<string, any> = {
      stripped: { questionID: 'q1', answer: { value: 'Agree' }, interviewProvenanceWithheld: true },
      whole: { questionID: 'q1', answer: { value: 'Agree' }, interviewProvenance: { originalPrediction: {} } },
    };
    const row = (copy: string) => ({
      questionId: 'q1',
      responder: AUTHOR,
      response: copies[copy],
      storageRefId: 'ref-1',
      timestamp: 100,
    });
    let questions: any = {};
    let users: any = {};
    for (const copy of order) {
      questions = mergeWorkerQuestionResponses(questions, [row(copy)], 'demo-sh', identity);
      users = mergeWorkerUserResponses(users, [row(copy)], identity);
    }
    expect(questions.worker.questionResponses.q1[AUTHOR]).toEqual(copies.whole);
    expect(users[AUTHOR].worker.data.questionResponses).toEqual([expect.objectContaining({ response: copies.whole })]);
  });

  it('rereads a stripped copy the reader now gets whole, such as one read before they signed in', async () => {
    let reader = '';
    const readBlob = jest.fn(async (options: Record<string, any>) => workerRead(reader)(options));
    let questions: any = {};
    const refresh = () =>
      hydrateWorkerCanonicalResponses({
        sessionSlug: 'demo-sh',
        sessionConfig: adminConfig,
        run: resolveWorkerResponseHydrationRun({ sessionConfig: adminConfig, sessionSlug: 'demo-sh', reader: AUTHOR })!,
        loadWorkerResponses: (options) =>
          loadWorkerResponses(options, { listSessionStorageRefsPage: listPage, readSessionStorageBlob: readBlob }),
        getAccount: () => AUTHOR,
        getProviderLike: () => null,
        getCurrentSessionConfig: () => adminConfig,
        shouldAbort: () => false,
        markLoading: () => {},
        markReady: () => {},
        createPersistenceError: (message) => new Error(message),
        updateQuestionsCacheAtomic: async (update) => {
          questions = update(questions);
          return true;
        },
        updateUserCacheAtomic: async () => true,
      });
    const cached = (responder: string) => questions.worker.questionResponses.q1[responder];
    // Cached stripped, as an older site or a read before signing in left it.
    await refresh();
    expect(cached(AUTHOR).interviewProvenanceWithheld).toBe(true);
    reader = AUTHOR;
    readBlob.mockClear();
    await refresh();
    // Only the author's own copy is read again, and it replaces the stripped one.
    expect(readBlob).toHaveBeenCalledTimes(1);
    expect(cached(AUTHOR).interviewProvenance).toEqual({ originalPrediction: { answer: 'Agree' } });
    expect(cached(AUTHOR).interviewProvenanceWithheld).toBeUndefined();
    expect(cached(OTHER).interviewProvenanceWithheld).toBe(true);
    // Whole now, it is reused.
    readBlob.mockClear();
    await refresh();
    expect(readBlob).not.toHaveBeenCalled();
  });
});

describe('reading a large listing', () => {
  const PAGES = RESPONSE_BATCH_CONCURRENCY + 4;
  const ref = (n: number) => `ref-${n}`;
  const listPage = async ({ cursor }: any) => {
    const start = Number(cursor || 0);
    return {
      items: Array.from({ length: 100 }, (_, i) => ({
        storageRef: { id: ref(start + i) },
        metadata: { responder: `p-${start + i}`, createdAt: '2026-01-01T00:00:00Z' },
      })),
      cursor: String(start + 100),
      listComplete: start + 100 >= PAGES * 100,
    };
  };
  const payload = (id: string) => ({ sessionSlug: 'demo-sh', sessionId: SESSION_ID, questionID: 'q1', answer: id });
  const batchDeps = (readSessionStorageBatch: any, listSessionStorageRefsPage: any = listPage) => ({
    listSessionStorageRefsPage,
    readSessionStorageBatch,
    readWorkerCapabilities: async () => ({ features: ['storage_read_batch_v1'] }) as any,
  });

  it('starts reading before the listing ends, a few batches at once, and keeps listing order', async () => {
    const pending: Array<{ ids: string[]; resolve: (value: unknown[]) => void }> = [];
    let listed = 0;
    let readsBeforeListingEnded = 0;
    const listing = jest.fn(async (options: any) => {
      const page = await listPage(options);
      listed += 1;
      return page;
    });
    const readBatch = jest.fn(
      ({ ids }: any) =>
        new Promise<unknown[]>((resolve) => {
          if (listed < PAGES) readsBeforeListingEnded += 1;
          pending.push({ ids, resolve });
        }),
    );
    const progress: number[] = [];
    const loading = loadWorkerResponses(
      {
        sessionSlug: 'demo-sh',
        sessionConfig: workerConfig,
        onRows: (rows, { loaded }) => rows.length && progress.push(loaded),
      },
      batchDeps(readBatch, listing),
    );
    const settle = async () => {
      for (let i = 0; i < 200; i += 1) await Promise.resolve();
    };
    await settle();
    // The listing ran on while the first batches were in flight, and never more than the limit at once.
    expect(listed).toBe(PAGES);
    expect(readsBeforeListingEnded).toBeGreaterThan(0);
    expect(pending).toHaveLength(RESPONSE_BATCH_CONCURRENCY);
    // Finish the batches last first: rows still come back in listing order.
    while (pending.length) {
      const batch = pending.pop()!;
      batch.resolve(batch.ids.map(payload));
      await settle();
    }
    const rows = await loading;
    expect(rows.map((row) => row.storageRefId)).toEqual(Array.from({ length: PAGES * 100 }, (_, i) => ref(i)));
    expect(readBatch).toHaveBeenCalledTimes(PAGES);
    expect(progress).toHaveLength(PAGES);
    expect(Math.max(...progress)).toBe(PAGES * 100);
  });

  // A members-only session refuses a signed-out batch; it is read again signed in, and the tab then sends that
  // route signed in. Six batches sent at once before that would all be read twice.
  it('holds a signed-in reader to one batch until a signed-out one comes back', async () => {
    const pending: Array<{ ids: string[]; resolve: (value: unknown[]) => void }> = [];
    const readBatch = jest.fn(
      ({ ids }: any) =>
        new Promise<unknown[]>((resolve) => {
          pending.push({ ids, resolve });
        }),
    );
    const loading = loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: workerConfig, account: '0xreader' },
      batchDeps(readBatch),
    );
    const settle = async () => {
      for (let i = 0; i < 200; i += 1) await Promise.resolve();
    };
    await settle();
    expect(pending).toHaveLength(1);
    const first = pending.shift()!;
    first.resolve(first.ids.map(payload));
    await settle();
    expect(pending).toHaveLength(RESPONSE_BATCH_CONCURRENCY);
    while (pending.length) {
      const batch = pending.shift()!;
      batch.resolve(batch.ids.map(payload));
      await settle();
    }
    expect(await loading).toHaveLength(PAGES * 100);
    expect(readBatch).toHaveBeenCalledTimes(PAGES);
  });

  // A members-only session refuses a signed-out load's first page. If the person's sign-in landed while that page
  // was in the air, the page was sent again signed in and the load read every answer as a reader who had gone,
  // beside the load the sign-in starts: every answer read twice.
  it('keeps a load that starts signed out signed out, whoever signs in meanwhile', async () => {
    const listing = jest.fn(listPage);
    const readBatch = jest.fn(async ({ ids }: any) => ids.map(payload));
    for (const account of [undefined, '']) {
      listing.mockClear();
      readBatch.mockClear();
      await loadWorkerResponses(
        { sessionSlug: 'demo-sh', sessionConfig: workerConfig, account },
        batchDeps(readBatch, listing),
      );
      expect(listing).toHaveBeenCalledTimes(PAGES);
      expect(readBatch).toHaveBeenCalledTimes(PAGES);
      expect(listing.mock.calls.map(([options]: any[]) => options.anonymousOnly)).toEqual(Array(PAGES).fill(true));
      expect(readBatch.mock.calls.map(([options]: any[]) => options.anonymousOnly)).toEqual(Array(PAGES).fill(true));
    }
    // One answer at a time, on a Worker without batches, as well.
    const readBlob = jest.fn(async () => new Response(JSON.stringify(payload('one'))));
    await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: workerConfig },
      {
        listSessionStorageRefsPage: listing,
        readSessionStorageBlob: readBlob,
        readWorkerCapabilities: async () => ({ features: [] }) as any,
      },
    );
    expect(readBlob).toHaveBeenCalledTimes(PAGES * 100);
    expect(readBlob.mock.calls.every(([options]: any[]) => options.anonymousOnly === true)).toBe(true);
  });

  it('leaves a signed-in reader free to sign its reads, and their own answers signed in', async () => {
    const listing = jest.fn(listPage);
    const readBatch = jest.fn(async ({ ids }: any) => ids.map(payload));
    await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: workerConfig, account: '0xreader' },
      batchDeps(readBatch, listing),
    );
    expect(listing.mock.calls.some(([options]: any[]) => 'anonymousOnly' in options)).toBe(false);
    expect(readBatch.mock.calls.some(([options]: any[]) => 'anonymousOnly' in options)).toBe(false);
    const own = jest.fn(async () => ({ items: [], cursor: null, listComplete: true }));
    await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: workerConfig, account: '0xreader', ownResponses: true },
      batchDeps(readBatch, own),
    );
    expect(own.mock.calls.some(([options]: any[]) => 'anonymousOnly' in options)).toBe(false);
  });

  it('counts each listed page while a reload reuses its cached answers', async () => {
    const readBatch = jest.fn(async ({ ids }: any) => ids.map(payload));
    const progress: Array<[number, number, boolean]> = [];
    // Every answer but the last page's is already cached, as after a reload.
    const cachedStorageRefIds = new Set(Array.from({ length: (PAGES - 1) * 100 }, (_, i) => ref(i)));
    await loadWorkerResponses(
      {
        sessionSlug: 'demo-sh',
        sessionConfig: workerConfig,
        cachedStorageRefIds,
        onRows: (_rows, { loaded, listed, listComplete }) => progress.push([loaded, listed, listComplete]),
      },
      batchDeps(readBatch),
    );
    // A count per page before the listing ends, then the one read.
    expect(progress.slice(0, PAGES - 1)).toEqual(
      Array.from({ length: PAGES - 1 }, (_, i) => [(i + 1) * 100, (i + 1) * 100, false]),
    );
    expect(progress[progress.length - 1]).toEqual([PAGES * 100, PAGES * 100, true]);
    expect(readBatch).toHaveBeenCalledTimes(1);
  });

  it('reads a failed batch once more and keeps its rows', async () => {
    let failed = false;
    const readBatch = jest.fn(async ({ ids }: any) => {
      if (ids[0] === ref(300) && !failed) {
        failed = true;
        throw new Error('Storage read failed (503).');
      }
      return ids.map(payload);
    });
    const rows = await loadWorkerResponses(
      { sessionSlug: 'demo-sh', sessionConfig: workerConfig },
      batchDeps(readBatch),
    );
    expect(rows).toHaveLength(PAGES * 100);
    expect(readBatch).toHaveBeenCalledTimes(PAGES + 1);
  });

  it('fails the load when a batch fails twice, without waiting on the rest of the listing', async () => {
    const listing = jest.fn(listPage);
    const readBatch = jest.fn(async ({ ids }: any) => {
      if (ids[0] === ref(0)) throw new Error('Storage read failed (503).');
      return ids.map(payload);
    });
    await expect(
      loadWorkerResponses({ sessionSlug: 'demo-sh', sessionConfig: workerConfig }, batchDeps(readBatch, listing)),
    ).rejects.toThrow('Storage read failed (503).');
    expect(readBatch.mock.calls.filter(([options]) => options.ids[0] === ref(0))).toHaveLength(2);
    expect(listing.mock.calls.length).toBeLessThan(PAGES);
  });
});

describe('Results while a load runs', () => {
  const row = (n: number) => ({
    questionId: 'q1',
    responder: `p-${n}`,
    response: { sessionSlug: 'demo-sh', sessionId: SESSION_ID, questionID: 'q1', answer: n },
    storageRefId: `ref-${n}`,
    timestamp: n + 1,
  });
  const hydrate = (loadWorkerResponses: any) => {
    let questions: any = {};
    const seen: any[] = [];
    const markProgress = jest.fn(() => seen.push(JSON.parse(JSON.stringify(questions.worker))));
    const markReady = jest.fn();
    const run = hydrateWorkerCanonicalResponses({
      sessionSlug: 'demo-sh',
      sessionConfig: workerConfig,
      run: resolveWorkerResponseHydrationRun({ sessionConfig: workerConfig, sessionSlug: 'demo-sh' })!,
      loadWorkerResponses,
      getAccount: () => '',
      getProviderLike: () => null,
      getCurrentSessionConfig: () => workerConfig,
      shouldAbort: () => false,
      markLoading: () => {},
      markReady,
      markProgress,
      createPersistenceError: (message) => new Error(message),
      updateQuestionsCacheAtomic: async (update) => {
        questions = update(questions);
        return true;
      },
      updateUserCacheAtomic: async () => true,
    });
    return { run, seen, markProgress, markReady, worker: () => questions.worker };
  };
  const tick = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };

  it('shows rows as they land, with how many are in hand, before the load ends', async () => {
    jest.useFakeTimers();
    try {
      let finish: (rows: any[]) => void = () => {};
      const { run, seen, markReady, worker } = hydrate(
        ({ onRows }: any) =>
          new Promise((resolve) => {
            onRows([row(0)], { loaded: 1, listed: 3, listComplete: false });
            finish = resolve;
          }),
      );
      await jest.advanceTimersByTimeAsync(0);
      await tick();
      expect(markReady).not.toHaveBeenCalled();
      expect(Object.keys(seen[0].questionResponses.q1)).toEqual(['p-0']);
      expect(seen[0].workerResponseLoadProgress).toEqual({ loaded: 1, listed: 3, listComplete: false });
      expect(seen[0].workerResponseHydrationStatus).toBe('loading');
      finish([row(0), row(1), row(2)]);
      await run;
      expect(markReady).toHaveBeenCalledWith(false);
      expect(Object.keys(worker().questionResponses.q1)).toEqual(['p-0', 'p-1', 'p-2']);
      expect(worker().workerResponseLoadProgress).toBeUndefined();
      expect(worker().workerResponseHydrationStatus).toBe('complete');
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps an older answer first seen mid-load once its newer version is withdrawn', async () => {
    let stored: Array<{ id: string; value: string; createdAt: string }> = [];
    let questions: any = {};
    const listPage = async () => ({
      items: stored.map(({ id, createdAt }) => ({ storageRef: { id }, metadata: { responder: '0xp', createdAt } })),
      cursor: null,
      listComplete: true,
    });
    const readBlob = async ({ storageRef }: any) => {
      // Slow enough that a mid-load merge runs before the load ends.
      await new Promise((resolve) => setTimeout(resolve, 20));
      const found = stored.find(({ id }) => id === storageRef.id)!;
      return new Response(
        JSON.stringify({ questionId: 'q', sessionSlug: 'demo-sh', sessionId: SESSION_ID, answer: found.value }),
      );
    };
    const hydrate = () =>
      hydrateWorkerCanonicalResponses({
        sessionSlug: 'demo-sh',
        sessionConfig: workerConfig,
        run: resolveWorkerResponseHydrationRun({ sessionConfig: workerConfig, sessionSlug: 'demo-sh' })!,
        loadWorkerResponses: (options) =>
          loadWorkerResponses(options, { listSessionStorageRefsPage: listPage, readSessionStorageBlob: readBlob }),
        getAccount: () => '',
        getProviderLike: () => null,
        getCurrentSessionConfig: () => workerConfig,
        shouldAbort: () => false,
        markLoading: () => {},
        markReady: () => {},
        markProgress: () => {},
        createPersistenceError: (message) => new Error(message),
        updateQuestionsCacheAtomic: async (update) => {
          questions = update(questions);
          return true;
        },
        updateUserCacheAtomic: async () => true,
      });
    stored = [{ id: 'r-b', value: 'newer', createdAt: '2026-10-02T00:00:00.000Z' }];
    await hydrate();
    expect(questions.worker.questionResponses.q['0xp'].answer).toBe('newer');
    // The newer version is withdrawn and the older one, never read before, is what this reader can see now.
    stored = [{ id: 'r-a', value: 'older', createdAt: '2026-10-01T00:00:00.000Z' }];
    await hydrate();
    expect(questions.worker.questionResponses.q['0xp'].answer).toBe('older');
  });

  it('marks a failed load so Results offer a retry, keeping the rows that landed', async () => {
    jest.useFakeTimers();
    try {
      const { run, markProgress, markReady, worker } = hydrate(async ({ onRows }: any) => {
        onRows([row(0)], { loaded: 1, listed: 3, listComplete: true });
        await jest.advanceTimersByTimeAsync(0);
        throw new Error('Storage read failed (503).');
      });
      await expect(run).rejects.toThrow('Storage read failed (503).');
      expect(markReady).not.toHaveBeenCalled();
      expect(markProgress).toHaveBeenCalled();
      expect(worker().workerResponseHydrationStatus).toBe('failed');
      expect(worker().workerResponseLoadProgress).toBeUndefined();
      expect(Object.keys(worker().questionResponses.q1)).toEqual(['p-0']);
    } finally {
      jest.useRealTimers();
    }
  });
});

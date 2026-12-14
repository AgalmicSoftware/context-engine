import {
  arweaveRuntime,
  fetchMock,
  type ResponseFixture,
  type FetchFixture,
  type CorsResolutionOptions,
  type CorsResolutionFixture,
} from './arweaveClient.testUtils';
/** @file arweaveClient.preflight.test.ts */
import { fetchWorkerWithAuth as fetchWorkerWithAuthImpl } from '../worker/workerAuth.js';
import {
  getCorsProxyUrlOrThrow as getCorsProxyUrlOrThrowImpl,
  resolveCorsProxyUrl as resolveCorsProxyUrlImpl,
} from '../worker/corsProxy.js';
import { readSessionScanSlugs as readSessionScanSlugsImpl } from '../session/sessionScanScope.js';
import { arweaveClient } from './arweaveClient.js';

jest.mock('../worker/workerAuth.js', () => ({
  fetchWorkerWithAuth: jest.fn(),
}));

jest.mock('../worker/corsProxy.js', () => ({
  getCorsProxyUrlOrThrow: jest.fn(),
  resolveCorsProxyUrl: jest.fn(),
}));

jest.mock('../session/sessionScanScope.js', () => ({
  readSessionScanSlugs: jest.fn(() => []),
}));

const fetchWorkerWithAuth =
  jest.mocked<(...args: Parameters<typeof fetchWorkerWithAuthImpl>) => Promise<ResponseFixture>>(
    fetchWorkerWithAuthImpl,
  );
const getCorsProxyUrlOrThrow = jest.mocked(getCorsProxyUrlOrThrowImpl);
const resolveCorsProxyUrl =
  jest.mocked<(options?: CorsResolutionOptions) => Promise<CorsResolutionFixture | null>>(resolveCorsProxyUrlImpl);
const readSessionScanSlugs = jest.mocked(readSessionScanSlugsImpl);

jest.setTimeout(20000);

const jsonResp = (status: number, payload: unknown = {}) => {
  const textBody = JSON.stringify(payload);
  const buildResponse = (): ResponseFixture => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => textBody,
    clone: () => buildResponse(),
  });
  return buildResponse();
};

const TEST_ARWEAVE_GATEWAY = 'https://arweave.example.test';
const PERMAGATE_GRAPHQL_URL = 'https://permagate.io/graphql'; // intentional: real URL - verifies production GraphQL precheck routing
const G8WAY_GRAPHQL_URL = 'https://g8way.io/graphql'; // intentional: real URL - verifies production GraphQL fallback routing

describe('arweaveClient.downloadDataFromArweave preflight routing', () => {
  beforeEach(() => {
    arweaveRuntime.fetch = jest.fn<ReturnType<FetchFixture>, Parameters<FetchFixture>>();
    arweaveRuntime.CE_ARWEAVE_DIRECT_TO_AR_IO = false;
    getCorsProxyUrlOrThrow.mockResolvedValue('https://selected.worker.example.test');
    resolveCorsProxyUrl.mockImplementation(async ({ sessionSlug } = {}) => {
      const slug = typeof sessionSlug === 'string' ? sessionSlug.trim() : '';
      return {
        url: 'https://selected.worker.example.test',
        session: {
          slug,
          __registry: {
            gateAuthority: 'onchain',
            gatesByResource: {
              arweave: { lookupStatus: 'ok', sbtAddresses: ['0xabc'] },
            },
          },
        },
      };
    });
    readSessionScanSlugs.mockReturnValue([]);
    fetchWorkerWithAuth.mockResolvedValue(jsonResp(200, { id: 'tx-default' }));
    try {
      delete arweaveRuntime.__CE_ARWEAVE_UPLOAD_FALLBACK__;
    } catch (_) {}
    try {
      delete arweaveRuntime.CE_ARWEAVE_GATEWAYS;
    } catch (_) {}
    try {
      delete arweaveRuntime.CE_ARWEAVE_GATEWAY_URL;
    } catch (_) {}
    try {
      delete arweaveRuntime.CE_ARWEAVE_AR_IO_URL;
    } catch (_) {}
  });

  afterEach(() => {
    jest.clearAllMocks();
    try {
      delete arweaveRuntime.CE_ARWEAVE_GATEWAYS;
    } catch (_) {}
    try {
      delete arweaveRuntime.CE_ARWEAVE_GATEWAY_URL;
    } catch (_) {}
    try {
      delete arweaveRuntime.CE_ARWEAVE_AR_IO_URL;
    } catch (_) {}
    try {
      delete arweaveRuntime.CE_ARWEAVE_DIRECT_TO_AR_IO;
    } catch (_) {}
    try {
      delete arweaveRuntime.CE_ARWEAVE_PREFLIGHT_SESSION_METADATA;
    } catch (_) {}
    try {
      delete arweaveRuntime.CE_ARWEAVE_PREFLIGHT_SBT_METADATA;
    } catch (_) {}
    try {
      delete arweaveRuntime.CE_ARWEAVE_PREFLIGHT_RESPONSE_PAYLOADS;
    } catch (_) {}
  });

  it('honors preflightTxExistence=false and skips graphql precheck even for response payload categories', async () => {
    fetchMock().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{"ok":true}',
    });

    const text = await arweaveClient.downloadDataFromArweave('skip-preflight-explicit', {
      gateways: [TEST_ARWEAVE_GATEWAY],
      retries: 0,
      cacheBypass: true,
      preflightTxExistence: false,
      debugContext: { category: 'question_response_payload' },
    });

    expect(text).toBe('{"ok":true}');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const calledUrl = String(fetchMock().mock.calls[0]?.[0] || '');
    expect(calledUrl).not.toContain('/graphql');
  });

  it('skips graphql precheck by default for session metadata reads and goes straight to the gateway', async () => {
    fetchMock().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{"session":"ok"}',
    });

    const text = await arweaveClient.downloadDataFromArweave('session-meta-no-preflight', {
      gateways: [TEST_ARWEAVE_GATEWAY],
      retries: 0,
      cacheBypass: true,
      debugContext: { category: 'session_registry_metadata' },
    });

    expect(text).toBe('{"session":"ok"}');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(String(fetchMock().mock.calls[0]?.[0] || '')).not.toContain('/graphql');
  });

  it('honors runtime overrides that enable session-metadata GraphQL precheck', async () => {
    arweaveRuntime.CE_ARWEAVE_PREFLIGHT_SESSION_METADATA = true;
    fetchMock().mockResolvedValueOnce(
      jsonResp(200, {
        data: { transactions: { edges: [] } },
      }),
    );

    await expect(
      arweaveClient.downloadDataFromArweave('session-meta-with-preflight', {
        gateways: [TEST_ARWEAVE_GATEWAY],
        retries: 0,
        cacheBypass: true,
        debugContext: { category: 'session_registry_metadata' },
      }),
    ).rejects.toMatchObject({
      name: 'ArweaveFetchError',
      status: 404,
      kind: 'not_found',
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(String(fetchMock().mock.calls[0]?.[0] || '')).toBe(PERMAGATE_GRAPHQL_URL);
  });

  it('skips graphql precheck by default for sbt metadata reads and goes straight to the gateway', async () => {
    fetchMock().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{"name":"badge"}',
    });

    const text = await arweaveClient.downloadDataFromArweave('sbt-meta-no-preflight', {
      gateways: [TEST_ARWEAVE_GATEWAY],
      retries: 0,
      cacheBypass: true,
      debugContext: { category: 'sbt_metadata' },
    });

    expect(text).toBe('{"name":"badge"}');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(String(fetchMock().mock.calls[0]?.[0] || '')).not.toContain('/graphql');
  });

  it('honors runtime overrides that disable response-payload GraphQL precheck', async () => {
    arweaveRuntime.CE_ARWEAVE_PREFLIGHT_RESPONSE_PAYLOADS = false;
    fetchMock().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{"response":"ok"}',
    });

    const text = await arweaveClient.downloadDataFromArweave('response-meta-no-preflight', {
      gateways: [TEST_ARWEAVE_GATEWAY],
      retries: 0,
      cacheBypass: true,
      debugContext: { category: 'survey_response_payload' },
    });

    expect(text).toBe('{"response":"ok"}');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(String(fetchMock().mock.calls[0]?.[0] || '')).not.toContain('/graphql');
  });

  it('prefers healthy GraphQL endpoints before legacy gateway prechecks', async () => {
    arweaveRuntime.CE_ARWEAVE_PREFLIGHT_SBT_METADATA = true;
    fetchMock().mockResolvedValueOnce(
      jsonResp(200, {
        data: { transactions: { edges: [] } },
      }),
    );

    await expect(
      arweaveClient.downloadDataFromArweave('graphql-primary-health-check', {
        gateways: [TEST_ARWEAVE_GATEWAY],
        retries: 0,
        cacheBypass: true,
        debugContext: { category: 'sbt_metadata' },
      }),
    ).rejects.toMatchObject({
      name: 'ArweaveFetchError',
      status: 404,
      kind: 'not_found',
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(String(fetchMock().mock.calls[0]?.[0] || '')).toBe(PERMAGATE_GRAPHQL_URL);
  });

  it('falls back to secondary GraphQL endpoints when the primary precheck is unhealthy', async () => {
    arweaveRuntime.CE_ARWEAVE_PREFLIGHT_SBT_METADATA = true;
    fetchMock()
      .mockResolvedValueOnce({
        ok: false,
        status: 502,
        json: async () => null,
        text: async () => '',
      })
      .mockResolvedValueOnce(
        jsonResp(200, {
          data: { transactions: { edges: [] } },
        }),
      );

    await expect(
      arweaveClient.downloadDataFromArweave('graphql-secondary-fallback', {
        gateways: [TEST_ARWEAVE_GATEWAY],
        retries: 0,
        cacheBypass: true,
        debugContext: { category: 'sbt_metadata' },
      }),
    ).rejects.toMatchObject({
      name: 'ArweaveFetchError',
      status: 404,
      kind: 'not_found',
    });

    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(String(fetchMock().mock.calls[0]?.[0] || '')).toBe(PERMAGATE_GRAPHQL_URL);
    expect(String(fetchMock().mock.calls[1]?.[0] || '')).toBe(G8WAY_GRAPHQL_URL);
  });
  it('rechecks a cached negative GraphQL result on a forced refresh', async () => {
    const opts = { gateways: [TEST_ARWEAVE_GATEWAY], retries: 0, preflightTxExistence: true };
    fetchMock()
      .mockResolvedValueOnce(jsonResp(200, { data: { transactions: { edges: [] } } }))
      .mockResolvedValueOnce(jsonResp(200, { data: { transactions: { edges: [{ node: { id: 'now-ready' } }] } } }))
      .mockResolvedValueOnce(jsonResp(200, { title: 'Recovered' }));
    await expect(arweaveClient.downloadDataFromArweave('now-ready', opts)).rejects.toMatchObject({ status: 404 });
    await expect(arweaveClient.downloadDataFromArweave('now-ready', { ...opts, cacheBypass: true })).resolves.toBe(
      '{"title":"Recovered"}',
    );
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  it('does not interpret GraphQL error documents as an authoritative missing transaction', async () => {
    fetchMock().mockImplementation(async (url) =>
      String(url).includes('/graphql')
        ? jsonResp(200, { errors: [{ message: 'Index unavailable' }] })
        : jsonResp(200, { title: 'Downloaded' }),
    );
    await expect(
      arweaveClient.downloadDataFromArweave('query-error', {
        gateways: [TEST_ARWEAVE_GATEWAY],
        preflightTxExistence: true,
        retries: 0,
      }),
    ).resolves.toBe('{"title":"Downloaded"}');
  });
});

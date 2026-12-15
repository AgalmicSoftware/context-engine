import assert from 'node:assert/strict';

import { Wallet } from 'ethers';
import sessionWorker, { SessionWriteCoordinator } from './worker.js';
import { ADMIN_ACTION_TYPES, buildAdminActionBodyHash, buildAdminActionTypedData } from './adminTypedData.mjs';

// Tests against the real Worker entry with in-memory KV and the real session
// coordinator, signing in exactly as the web client does.
export const SLUG = 'runtime-session';
export const SESSION_ID = '0x0123456789abcdef0123456789abcdef';
export const WORKER_ORIGIN = 'https://worker.example';
export const APP_ORIGIN = 'https://app.example';

const cloneValue = (value) => (value === undefined ? undefined : structuredClone(value));

// Set to `coordinator-v1`, every suite built on this fixture runs against a
// session that keeps its answers in its coordinator; unset, against KV.
export const ANSWER_STORE = process.env.CE_TEST_ANSWER_STORE || '';
// For a test that writes or stubs KV answer rows directly; answerStoreRoutes.test.mjs covers the other format.
export const KV_ANSWERS_ONLY = ANSWER_STORE ? { skip: 'writes KV answer rows directly' } : {};

export const createMemoryKv = (seed = {}) => {
  const values = new Map(Object.entries(seed));
  const metadata = new Map();
  return {
    values,
    async get(key, typeOrOptions) {
      // Cloudflare's bulk get: up to 100 keys in one call, answered as a Map.
      if (Array.isArray(key)) return new Map(await Promise.all(key.map(async (name) => [name, await this.get(name, typeOrOptions)])));
      const value = values.has(key) ? values.get(key) : null;
      const type = typeof typeOrOptions === 'string' ? typeOrOptions : typeOrOptions?.type;
      if (value == null || !type || type === 'text') return value;
      if (type === 'json') return JSON.parse(value);
      return value;
    },
    async put(key, value, options) {
      values.set(key, value);
      if (options?.metadata) metadata.set(key, structuredClone(options.metadata));
      else metadata.delete(key);
    },
    async delete(key) {
      metadata.delete(key);
      return values.delete(key);
    },
    async list({ prefix = '', limit = 1000, cursor = '' } = {}) {
      const names = [...values.keys()].filter((key) => key.startsWith(prefix)).sort();
      const offset = cursor ? Number.parseInt(cursor, 10) || 0 : 0;
      const selected = names.slice(offset, offset + limit);
      const nextOffset = offset + selected.length;
      return {
        keys: selected.map((name) => (metadata.has(name) ? { name, metadata: structuredClone(metadata.get(name)) } : { name })),
        list_complete: nextOffset >= names.length,
        cursor: nextOffset >= names.length ? '' : String(nextOffset),
      };
    },
  };
};

// A coordinator object's storage as the runtime gives it: keys kept sorted,
// one operation at a time, a transaction undone whole if it throws. `rows`
// counts what Cloudflare bills: a row per key read, listed, written or deleted.
export const createDurableStorage = () => {
  const values = new Map();
  const keys = [];
  const rows = { read: 0, written: 0 };
  let undo = null;
  let tail = Promise.resolve();
  const enqueue = (operation) => {
    const run = tail.then(operation);
    tail = run.catch(() => undefined);
    return run;
  };
  const at = (key) => {
    let low = 0;
    let high = keys.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (keys[middle] < key) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const remember = (key) => {
    if (undo && !undo.has(key)) undo.set(key, values.has(key) ? { value: values.get(key) } : null);
  };
  const set = (key, value) => {
    remember(key);
    if (!values.has(key)) keys.splice(at(key), 0, key);
    values.set(key, value);
  };
  const drop = (key) => {
    if (!values.has(key)) return false;
    remember(key);
    keys.splice(at(key), 1);
    values.delete(key);
    return true;
  };
  const direct = {
    get: async (key) => {
      rows.read += 1;
      return cloneValue(values.get(key));
    },
    put: async (key, value) => {
      rows.written += 1;
      set(key, cloneValue(value));
    },
    // One key, or an array of keys answered with how many were there.
    delete: async (key) => {
      rows.written += [key].flat().length;
      return Array.isArray(key) ? key.filter(drop).length : drop(key);
    },
    // As the runtime's list: sorted, `end` exclusive, `reverse` from the end.
    list: async ({ prefix = '', startAfter = '', end = '', reverse = false, limit = Infinity } = {}) => {
      let from = at(prefix);
      if (startAfter && startAfter >= prefix) from = at(startAfter) + (values.has(startAfter) ? 1 : 0);
      let to = from;
      if (prefix) to = Math.max(from, at(`${prefix}￿`));
      else to = keys.length;
      if (end) to = Math.min(to, at(end));
      to = Math.max(from, to);
      const names = reverse
        ? keys.slice(Number.isFinite(limit) ? Math.max(from, to - limit) : from, to).reverse()
        : keys.slice(from, Number.isFinite(limit) ? Math.min(to, from + limit) : to);
      rows.read += names.length;
      return new Map(names.map((key) => [key, cloneValue(values.get(key))]));
    },
  };
  return {
    rows,
    get: (key) => enqueue(() => direct.get(key)),
    put: (key, value) => enqueue(() => direct.put(key, value)),
    delete: (key) => enqueue(() => direct.delete(key)),
    list: (options) => enqueue(() => direct.list(options)),
    setAlarm: async () => {},
    getAlarm: async () => null,
    transaction: (callback) => enqueue(async () => {
      undo = new Map();
      try {
        return await callback(direct);
      } catch (error) {
        const changed = undo;
        undo = null;
        for (const [key, prior] of changed) {
          if (prior) set(key, prior.value);
          else drop(key);
        }
        throw error;
      } finally {
        undo = null;
      }
    }),
  };
};

const payloadAccessControl = Object.freeze({ gate: 'none', encryption: 'none' });

export const buildPublicSessionConfig = ({ admin, overrides = {} }) => ({
  slug: SLUG,
  sessionId: SESSION_ID,
  configRevision: 'runtime-v1',
  sessionName: 'Runtime session',
  adminAddress: admin,
  allowOrigins: [APP_ORIGIN],
  sessionModeProfile: {
    profileVersion: 1,
    preset: 'fast_cheap_cloudflare',
    authority: { mode: 'worker_canonical' },
    evm: { registryChainId: null },
    storage: { backend: 'cloudflare', payloadAccessControl },
    identity: { default: 'passkey', enabled: ['passkey'] },
    authorization: { mechanisms: ['worker_roles'] },
    encryption: { mode: 'none' },
    surfaces: { web: true, telegram: false, miniApp: false, agentHttp: false, mcp: false, ceCc: false },
    results: { visibility: 'public_full_if_storage_public' },
  },
  storageProfile: {
    type: 'session_storage_profile',
    version: 'session-storage-profile-v1',
    backend: 'cloudflare',
    sessionOwned: true,
    resources: {
      docsContext: 'active', questions: 'active', surveys: 'active', responses: 'active',
      generatedArtifacts: 'active', media: 'active', images: 'active',
    },
    payloadAccessControl,
  },
  workerAuthority: { version: 1, participantScopes: ['storage', 'groups'], anonymousScopes: ['ai'] },
  ...(ANSWER_STORE ? { answerStore: ANSWER_STORE } : {}),
  ...overrides,
});

// `onCoordinatorFetch` sees every coordinator call, for request budgets.
export const createSessionEnv = ({ configOverrides = {}, onCoordinatorFetch } = {}) => {
  const admin = Wallet.createRandom();
  const config = buildPublicSessionConfig({ admin: admin.address, overrides: configOverrides });
  const instances = new Map();
  const storages = new Map();
  // Each object itself, for a test that fires its alarm.
  const coordinators = new Map();
  const env = {
    GROUP_KV: createMemoryKv({ [`session:${SLUG}:config`]: JSON.stringify(config) }),
    CE_STORAGE_INDEX_KV: createMemoryKv(),
    TOKEN_HMAC_SECRET: 'runtime-token-hmac-secret',
    DEFAULT_SESSION_SLUG: SLUG,
    CE_SESSION_COORDINATOR: {
      idFromName: (name) => `memory:${name}`,
      get: (id) => {
        if (!instances.has(id)) {
          const storage = createDurableStorage();
          storages.set(id, storage);
          const coordinator = new SessionWriteCoordinator({ storage }, env);
          coordinators.set(id, coordinator);
          instances.set(id, {
            fetch: (input, init) => {
              const request = input instanceof Request ? input : new Request(input, init);
              onCoordinatorFetch?.(request);
              return coordinator.fetch(request);
            },
          });
        }
        return instances.get(id);
      },
    },
  };
  return { admin, config, env, storages, coordinators };
};

export const fetchWorker = (request, env) => sessionWorker.fetch(request, env, { waitUntil() {} });

export const makeRequest = (path, { method = 'GET', token = '', body, origin = APP_ORIGIN } = {}) => {
  const headers = new Headers();
  if (origin) headers.set('Origin', origin);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  return new Request(`${WORKER_ORIGIN}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
};

export const readJson = async (response) => ({ status: response.status, body: await response.json() });

const requestNonce = async ({ env, address, adminAction = false }) => readJson(await fetchWorker(makeRequest('/auth/nonce', {
  method: 'POST',
  body: { address, sessionSlug: SLUG, sessionId: SESSION_ID, ...(adminAction ? { adminAction: true } : {}) },
}), env));

// The exact message shape the web client builds in workerAuth.ts.
const buildClientSiweMessage = ({ address, nonce }) => {
  const issuedAt = new Date(Date.now() - 10_000).toISOString();
  const expirationTime = new Date(Date.now() + 3_600_000).toISOString();
  return `${new URL(APP_ORIGIN).host} wants you to sign in with your Ethereum account:\n${address}\n\nSign in to Context Engine.\n\nURI: ${APP_ORIGIN}\nVersion: 1\nChain ID: 1\nNonce: ${nonce}\nIssued At: ${issuedAt}\nExpiration Time: ${expirationTime}\nResources:\n- ${WORKER_ORIGIN}\n- urn:context-engine:session:id:${SESSION_ID}`;
};

export const login = async ({ env, wallet }) => {
  const nonce = await requestNonce({ env, address: wallet.address });
  assert.equal(nonce.status, 200, JSON.stringify(nonce.body));
  const message = buildClientSiweMessage({ address: wallet.address, nonce: nonce.body.nonce });
  const result = await readJson(await fetchWorker(makeRequest('/auth/login', {
    method: 'POST',
    body: { address: wallet.address, sessionSlug: SLUG, sessionId: SESSION_ID, message, signature: await wallet.signMessage(message) },
  }), env));
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body.token;
};

export const uploadJson = async ({ env, token, resource, data, requestId }) => readJson(await fetchWorker(makeRequest('/storage/upload', {
  method: 'POST',
  token,
  body: { data, contentType: 'application/json', resource, ...(requestId ? { requestId } : {}) },
}), env));

export const signedAdminRequest = async ({ env, wallet, action, body = {}, expiration = Math.floor(Date.now() / 1000) + 300 }) => {
  const nonce = await requestNonce({ env, address: wallet.address, adminAction: true });
  assert.equal(nonce.status, 200, JSON.stringify(nonce.body));
  const unsigned = { address: wallet.address, sessionSlug: SLUG, sessionId: SESSION_ID, ...body };
  const typedData = buildAdminActionTypedData({
    action,
    slug: SLUG,
    bodyHash: buildAdminActionBodyHash(unsigned),
    nonce: nonce.body.nonce,
    audience: APP_ORIGIN,
    expiration,
  });
  const signature = await wallet.signTypedData(typedData.domain, ADMIN_ACTION_TYPES, typedData.message);
  return readJson(await fetchWorker(makeRequest(`/admin/${action}`, {
    method: 'POST',
    body: { ...unsigned, ...typedData.message, signature },
  }), env));
};

// The Worker gives one account five sign-in nonces a minute. These tests sign far more often than a person or an
// agent does, so that one count is always answered "allowed" here; every other limit is the real one.
export const withoutNonceLimit = (env) => {
  const binding = env.CE_SESSION_COORDINATOR;
  env.CE_SESSION_COORDINATOR = {
    idFromName: binding.idFromName,
    get: (id) => ({
      fetch: async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (new URL(request.url).pathname === '/auth-state/rate/check') {
          const payload = await request.clone().json();
          if (String(payload?.route).startsWith('authnonce')) return new Response(JSON.stringify({ ok: true, allowed: true, count: 1, resetAtMs: payload.resetAtMs }), { headers: { 'Content-Type': 'application/json' } });
        }
        return binding.get(id).fetch(request);
      },
    }),
  };
  return env;
};

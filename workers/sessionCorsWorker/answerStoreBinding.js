import { SESSION_COORDINATOR_UNAVAILABLE } from '../../shared/sessionCoordinatorBusy.mjs';
import { sessionSlugStorageKey } from './sessionSlugResolution.js';

// A session whose config carries this keeps its answers in its coordinator's
// storage (answerStore.js) instead of KV. The marker is set when the session
// is created and never changes; a session without it is read and written
// exactly as before, through the KV binding itself.
export const ANSWER_STORE_COORDINATOR = 'coordinator-v1';
export const ANSWER_STORE_FEATURE = 'answer_store_coordinator_v1';
export const usesCoordinatorAnswers = (config) => config?.answerStore === ANSWER_STORE_COORDINATOR;

// Sessions known, per env, to keep answers in their coordinator, by slug key.
const routed = new WeakMap();
const routers = new WeakMap();

// Called wherever a session's config is read. `call(operation, payload)`
// reaches the session's answer store and resolves to its result, or to null
// when the coordinator cannot answer. The coordinator itself passes
// `local: true` and its own storage; a Worker's call through the binding is
// preferred where both share one env, as in tests.
export const routeSessionAnswers = (env, slug, config, call, { local = false } = {}) => {
  if (!env || typeof env !== 'object') return;
  const key = sessionSlugStorageKey(slug);
  const sessions = routed.get(env);
  if (!usesCoordinatorAnswers(config)) {
    sessions?.delete(key);
    return;
  }
  const known = sessions?.get(key);
  if (known) {
    // A coordinator rebuilt in this isolate brings its own storage: the latest wins.
    if (local) known.local = call;
    else known.remote ??= call;
    return;
  }
  const session = {
    [local ? 'local' : 'remote']: call,
    index: `ce-storage:${key}:responses:`,
    all: `ce-storage:${key}:`,
    payload: `ce-storage-payload:${key}:`,
    // Rows a list just returned, kept for the bulk get that follows it.
    listed: new Map(),
    // Payload ids found in KV: other resources', never asked of the coordinator again.
    elsewhere: new Set(),
  };
  if (sessions) sessions.set(key, session);
  else routed.set(env, new Map([[key, session]]));
};

export const sessionAnswersRouted = (env, slug) => !!routed.get(env)?.has(sessionSlugStorageKey(slug));

const LISTED_ROWS_KEPT = 2000;
// A listed row serves the bulk get that follows its list, not a read much later.
const LISTED_ROW_MS = 5000;
const takeListed = (session, id) => {
  const kept = session.listed.get(id);
  if (!kept) return undefined;
  session.listed.delete(id);
  return Date.now() - kept.at < LISTED_ROW_MS ? kept.m : undefined;
};
const ELSEWHERE_IDS_KEPT = 5000;
const noteElsewhere = (session, id) => {
  if (session.elsewhere.size >= ELSEWHERE_IDS_KEPT) session.elsewhere.clear();
  session.elsewhere.add(id);
};
const unavailable = () => Object.assign(new Error(SESSION_COORDINATOR_UNAVAILABLE), { status: 503 });
const ask = async (session, operation, payload) => {
  const result = await (session.remote || session.local)(operation, payload);
  if (!result) throw unavailable();
  if (result.tooLarge) throw Object.assign(new Error('This answer is too large to store.'), { status: 413 });
  return result;
};
const asType = (value, typeOrOptions) => {
  const type = typeof typeOrOptions === 'string' ? typeOrOptions : typeOrOptions?.type;
  return value != null && type === 'json' ? JSON.parse(value) : value;
};
const isAnswerPayload = (value) => {
  if (typeof value !== 'string') return false;
  try { return JSON.parse(value)?.metadata?.resource === 'responses'; } catch { return false; }
};

// The KV binding's own surface. Answer index rows, and the payloads of those
// answers, go to the session's coordinator; every other key goes to KV.
const createRouter = (kv, sessions) => {
  const find = (key) => {
    if (typeof key !== 'string') return null;
    for (const session of sessions.values()) {
      if (key.startsWith(session.index)) return { session, id: key.slice(session.index.length), kind: 'index' };
      if (key.startsWith(session.payload)) {
        const id = key.slice(session.payload.length);
        return session.elsewhere.has(id) ? null : { session, id, kind: 'payload' };
      }
    }
    return null;
  };
  const readOne = async (key, typeOrOptions) => {
    const hit = find(key);
    if (!hit) return kv.get(key, typeOrOptions);
    if (hit.kind === 'index') {
      const kept = takeListed(hit.session, hit.id);
      if (kept !== undefined) return asType(kept, typeOrOptions);
      return asType((await ask(hit.session, 'read', { ids: [hit.id] })).index[hit.id] ?? null, typeOrOptions);
    }
    const stored = (await ask(hit.session, 'read', { payloadIds: [hit.id] })).payloads[hit.id];
    if (stored != null) return asType(stored, typeOrOptions);
    const other = await kv.get(key, typeOrOptions);
    if (other != null) noteElsewhere(hit.session, hit.id);
    return other;
  };
  const readMany = async (keys, typeOrOptions) => {
    // A bulk get of one key shares the single read's lookup.
    if (keys.length === 1) return new Map([[keys[0], await readOne(keys[0], typeOrOptions)]]);
    const values = new Map();
    const elsewhere = [];
    const bySession = new Map();
    for (const key of keys) {
      const hit = find(key);
      if (!hit) { elsewhere.push(key); continue; }
      const kept = hit.kind === 'index' ? takeListed(hit.session, hit.id) : undefined;
      if (kept !== undefined) {
        values.set(key, asType(kept, typeOrOptions));
        continue;
      }
      if (!bySession.has(hit.session)) bySession.set(hit.session, []);
      bySession.get(hit.session).push({ key, ...hit });
    }
    for (const [session, hits] of bySession) {
      const read = await ask(session, 'read', {
        ids: hits.filter((hit) => hit.kind === 'index').map((hit) => hit.id),
        payloadIds: hits.filter((hit) => hit.kind === 'payload').map((hit) => hit.id),
      });
      for (const hit of hits) {
        const stored = hit.kind === 'index' ? read.index[hit.id] ?? null : read.payloads[hit.id] ?? null;
        // A payload the store does not hold belongs to another resource.
        if (stored == null && hit.kind === 'payload') elsewhere.push(hit.key);
        else values.set(hit.key, asType(stored, typeOrOptions));
      }
    }
    if (elsewhere.length) {
      for (const [key, value] of await kv.get(elsewhere, typeOrOptions)) {
        values.set(key, value);
        const hit = value != null ? find(key) : null;
        if (hit?.kind === 'payload') noteElsewhere(hit.session, hit.id);
      }
    }
    return new Map(keys.map((key) => [key, values.get(key) ?? null]));
  };
  const keep = (session, rows) => {
    if (session.listed.size + rows.length > LISTED_ROWS_KEPT) session.listed.clear();
    const at = Date.now();
    for (const row of rows) session.listed.set(row.id, { m: row.m, at });
  };
  // Answers after `position` as a KV list page; the cursor is the log position.
  const listAnswers = async (session, { position, limit, responder, questions, mark = '' }) => {
    const page = await ask(session, 'list', { after: position, limit, ...(responder ? { responder } : {}), ...(questions ? { questions } : {}) });
    keep(session, page.rows);
    return {
      keys: page.rows.map((row) => ({ name: `${session.index}${row.id}`, ...(row.lm ? { metadata: row.lm } : {}) })),
      list_complete: page.complete,
      cursor: page.complete ? '' : `${mark}${page.last}`,
      // Where a reader that has everything up to here asks from next time.
      answerPosition: page.last,
      answersRemoved: page.removed,
      // A list by question that had to walk the whole log.
      ...(page.scanned ? { answersScanned: true } : {}),
    };
  };
  const listPayloads = async (session, { after, limit }) => {
    const page = await ask(session, 'list-payloads', { after, limit });
    return {
      keys: page.ids.map((id) => ({ name: `${session.payload}${id}` })),
      list_complete: page.complete,
      cursor: page.complete ? '' : `a:${page.last}`,
    };
  };
  // A prefix that spans KV rows and answers: KV's pages first, then answers.
  const listAcross = async (session, { prefix, cursor, limit, answers, ...rest }) => {
    const inAnswers = cursor.startsWith('a:');
    let keys = [];
    if (!inAnswers) {
      const listed = await kv.list({ ...rest, prefix, ...(cursor ? { cursor: cursor.slice(2) } : {}), ...(limit ? { limit } : {}) });
      if (listed?.list_complete === false) return { ...listed, cursor: `k:${listed.cursor}` };
      keys = Array.isArray(listed?.keys) ? listed.keys : [];
      if (limit && keys.length >= limit) return { keys, list_complete: false, cursor: 'a:' };
    }
    const page = await answers(inAnswers ? cursor.slice(2) : '', limit ? limit - keys.length : undefined);
    return { ...page, keys: [...keys, ...page.keys] };
  };
  return {
    // Whether this session's answers are kept in its coordinator. Other
    // sessions served through the same env stay on KV in every respect.
    keepsAnswers: (slug) => sessions.has(sessionSlugStorageKey(slug)),
    get: (key, typeOrOptions) => (Array.isArray(key) ? readMany(key, typeOrOptions) : readOne(key, typeOrOptions)),
    getWithMetadata: (...args) => kv.getWithMetadata(...args),
    async put(key, value, options) {
      const hit = find(key);
      if (hit?.kind === 'index') {
        await ask(hit.session, 'put', { id: hit.id, metadata: value, listMetadata: options?.metadata ?? null });
      } else if (hit && isAnswerPayload(value)) {
        await ask(hit.session, 'put', { id: hit.id, payload: value });
      } else {
        await kv.put(key, value, options);
      }
    },
    // An answer's payload and index row in one coordinator call.
    async putAnswer({ slug, id, metadata, listMetadata, payload }) {
      const session = sessions.get(sessionSlugStorageKey(slug));
      if (!session) throw unavailable();
      await ask(session, 'put', { id, metadata, listMetadata: listMetadata ?? null, ...(payload ? { payload } : {}) });
    },
    // Any other call on the session's answer store, such as its tally's.
    askAnswerStore(slug, operation, payload = {}) {
      const session = sessions.get(sessionSlugStorageKey(slug));
      if (!session) throw unavailable();
      return ask(session, operation, payload);
    },
    async delete(key) {
      const hit = find(key);
      if (!hit) return kv.delete(key);
      hit.session.listed.delete(hit.id);
      const removed = await ask(hit.session, 'remove', { id: hit.id, [hit.kind]: true });
      // A payload this store never held is another resource's, in KV.
      return hit.kind === 'payload' && !removed.found ? kv.delete(key) : undefined;
    },
    async list(options = {}) {
      const { prefix = '', cursor = '', limit, responder, questions, ...rest } = options;
      for (const session of sessions.values()) {
        if (prefix === session.index) {
          return listAnswers(session, { position: Number(cursor) || 0, limit, responder, questions });
        }
        if (prefix === session.all) {
          return listAcross(session, { ...rest, prefix, cursor, limit,
            answers: (at, room) => listAnswers(session, { position: Number(at) || 0, limit: room, mark: 'a:' }) });
        }
        if (prefix === session.payload) {
          return listAcross(session, { ...rest, prefix, cursor, limit,
            answers: (at, room) => listPayloads(session, { after: at, limit: room }) });
        }
      }
      return kv.list({ ...options, prefix });
    },
  };
};

// A binding for one session's answers that does not depend on which config was
// last read: a restore writes where its archive says, whatever the target holds.
export const answerStoreIndex = (kv, slug, call) => {
  const key = sessionSlugStorageKey(slug);
  return createRouter(kv, new Map([[key, {
    remote: call,
    index: `ce-storage:${key}:responses:`,
    all: `ce-storage:${key}:`,
    payload: `ce-storage-payload:${key}:`,
    listed: new Map(),
    elsewhere: new Set(),
  }]]));
};

// The storage index for `env`: the KV binding itself, unless a session read
// through this env keeps its answers in its coordinator.
export const routedStorageIndex = (env, kv) => {
  const sessions = kv ? routed.get(env) : null;
  if (!sessions?.size) return kv;
  const current = routers.get(env);
  if (current?.kv === kv) return current.router;
  const router = createRouter(kv, sessions);
  routers.set(env, { kv, router });
  return router;
};

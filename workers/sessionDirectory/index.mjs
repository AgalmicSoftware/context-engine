// The directory stores addresses only. Registration is authorised by the organiser's
// signed, finalised Session Worker settings, never by a claim from the browser.
import reserved from '../../known-sessions.json' with { type: 'json' };

const builtIns = new Set([
  ...Object.keys(reserved), 'general', 'new', 'demo', 'demo-1', 'demo-2', 'demo-interview',
  'debate', 'constructor', 'prototype', 'admin', 'settings',
]);
const validSlug = (s) => /^[a-z0-9][a-z0-9_-]{0,127}$/.test(s);
const workerOrigin = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.workers\.dev$/;
const json = (body, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

// Only a small descriptor can cross this boundary. Never follow a redirect
// or forward cookies, invitations or user credentials to either service.
const readSmallJson = async (message) => {
  if (!message.body || !/^application\/json\b/i.test(message.headers.get('Content-Type') || '')) return null;
  const reader = message.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let data = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(data + decoder.decode());
      size += value.byteLength;
      if (size > 1024) {
        void reader.cancel().catch(() => {});
        return null;
      }
      data += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
};

export async function directoryRequest(request, db, fetchImpl = fetch) {
  const { pathname, searchParams } = new URL(request.url);
  const get = request.method === 'GET';
  if (get && pathname === '/v1/listed') {
    const after = searchParams.get('after') || '';
    if (after && !validSlug(after)) return json(null, 400);
    const { results } = await db.prepare(
      'SELECT slug,worker,sessionId FROM session_links WHERE listed=1 AND slug>? ORDER BY slug LIMIT 100'
    ).bind(after).all();
    return json(results);
  }
  const slug = /^\/v1\/sessions\/([^/]+)$/.exec(pathname)?.[1];
  if (!slug || !validSlug(slug)) return json(null, 404);
  if (builtIns.has(slug)) return json(null, 409);
  const lookup = () => db.prepare('SELECT worker,sessionId FROM session_links WHERE slug=?').bind(slug).first();
  const existing = await lookup();
  if (get) return existing ? json({ worker: existing.worker, sessionId: existing.sessionId }) : json(null, 404);
  if (request.method !== 'POST') return json(null, 405);
  const claim = await readSmallJson(request);
  const { worker, sessionId } = claim || {};
  if (typeof worker !== 'string' || !workerOrigin.test(worker) || typeof sessionId !== 'string'
      || !/^0x(?!0{32})[0-9a-f]{32}$/.test(sessionId) || Object.keys(claim).length !== 2) return json(null, 400);
  const matches = (row) => row?.worker === worker && row.sessionId === sessionId;
  if (existing) return matches(existing) ? json(claim) : json(null, 409);
  const response = await fetchImpl(worker + '/session-config?slug=' + slug + '&directory=1', {
    redirect: 'manual', signal: AbortSignal.timeout(5000),
    headers: { Accept: 'application/json', 'X-Session-Slug': slug },
  });
  const proof = response.ok && await readSmallJson(response);
  if (!matches(proof) || proof.slug !== slug || !['link', 'listed'].includes(proof.mode)) return json(null, 403);
  // A simultaneous Create can win between the initial read and the remote verification.
  await db.prepare('INSERT INTO session_links(slug,worker,sessionId,listed) VALUES (?,?,?,?) ON CONFLICT(slug) DO NOTHING')
    .bind(slug, worker, sessionId, proof.mode === 'listed' ? 1 : 0).run();
  return matches(await lookup()) ? json(claim) : json(null, 409);
}

export default {
  async fetch(request, env) {
    try {
      return await directoryRequest(request, env.DB);
    } catch {
      return json(null, 503);
    }
  },
};

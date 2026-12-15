import test from 'node:test';
import assert from 'node:assert/strict';
import { directoryRequest } from '../../workers/sessionDirectory/index.mjs';

const worker = 'https://ce-town-hall.organiser.workers.dev';
const sessionId = '0x' + 'ab'.repeat(16);
const claim = { worker, sessionId };
const receipt = { ...claim, slug: 'town-hall', mode: 'link' };
const entry = 'https://links.example/v1/sessions/town-hall';
const request = (url = entry, body = null) => new Request(url, body && {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

function fixture() {
  const rows = new Map();
  const db = {
    prepare(sql) {
      return { bind(...values) {
        const [slug, worker, sessionId, listed] = values;
        return {
          run: async () => {
            assert.match(sql, /ON CONFLICT.*DO NOTHING/);
            if (!rows.has(slug)) rows.set(slug, { worker, sessionId, listed });
          },
          first: async () => rows.get(slug) || null,
          all: async () => ({ results: [...rows].filter(([, row]) => row.listed)
            .map(([slug, { worker, sessionId }]) => ({ slug, worker, sessionId })) }),
        };
      } };
    },
  };
  const calls = [];
  const send = (req, reply = receipt) => directoryRequest(req, db, async (url, init) => {
    calls.push(String(url));
    assert.equal(init.redirect, 'manual');
    assert.equal(init.headers['X-Session-Slug'], 'town-hall');
    assert.equal(init.headers.Authorization, undefined);
    return Response.json(reply);
  });
  return { rows, calls, send };
}

test('only a Worker-confirmed identity can claim an address and replays never replace it', async () => {
  const { send, calls } = fixture();
  assert.equal((await send(request())).status, 404);
  for (const change of [{ mode: 'off' }, { sessionId: '0x' + 'aa'.repeat(16) }, { slug: 'other' }, { worker: 'https://other.example' }]) {
    assert.equal((await send(request(entry, claim), { ...receipt, ...change })).status, 403);
  }
  assert.deepEqual([...new Set(calls)], [worker + '/session-config?slug=town-hall&directory=1']);
  for (let i = 0; i < 2; i++) assert.equal((await send(request(entry, claim))).status, 200);
  const different = { worker: 'https://second.team.workers.dev', sessionId };
  assert.equal((await send(request(entry, different), { ...receipt, ...different })).status, 409);
  assert.deepEqual(await (await send(request())).json(), claim);
  assert.deepEqual(await (await send(request('https://links.example/v1/listed'))).json(), []);
});

test('only explicit listing permission is discoverable, with no config or personal data', async () => {
  const { send } = fixture();
  await send(request(entry, claim), { ...receipt, mode: 'listed', sessionInfo: 'not for the directory' });
  assert.deepEqual(await (await send(request('https://links.example/v1/listed'))).json(), [{ slug: 'town-hall', ...claim }]);
});

test('preserves built-ins and declines invalid registrations before any external lookup', async () => {
  const { send, calls } = fixture();
  for (const slug of ['general','new','demo','demo-interview','eddy26','coevcon','constructor','bad%20slug']) {
    assert.ok((await send(request(entry.replace('town-hall', slug), claim))).status >= 400);
  }
  for (const w of ['http://localhost', 'https://unrelated.example', worker + '/elsewhere', worker + '?foo=1']) {
    assert.equal((await send(request(entry, { ...claim, worker:w }))).status, 400);
  }
  assert.equal((await send(request(entry, { ...claim, listed: true }))).status, 400);
  assert.deepEqual(calls, []);
});

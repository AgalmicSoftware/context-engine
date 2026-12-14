import test from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { createWorkerClient, resolveLoginOrigin } from './workerClient.mjs';
import { parseSiweMessage, validateSiweResources } from '../../workers/sessionCorsWorker/siweMessageValidation.js';

const TRUSTED = ['https://contextengine.sh', 'https://www.contextengine.sh'];
const SESSION_ID = '0x00112233445566778899aabbccddeeff';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('registry sign-in loads chain config and signs the slug without sending a session id', async () => {
  for (const slug of ['town-hall', 'general']) {
    const calls = [];
    const config = { sessionId: SESSION_ID, networkChainId: 11155420 };
    const client = createWorkerClient({
      workerOrigin: 'https://w.example.dev', slug, trustedOrigins: TRUSTED,
      wallet: ethers.Wallet.createRandom(), registryConfigLoader: async () => config,
      fetchImpl: async (url, init) => {
        const path = new URL(url).pathname;
        const body = JSON.parse(init.body);
        calls.push(path);
        assert.equal(Object.hasOwn(body, 'sessionId'), false);
        if (path === '/auth/nonce') return json({ nonce: 'n1abcdefgh' });
        assert.equal(path, '/auth/login');
        const siwe = parseSiweMessage(body.message);
        assert.equal(siwe.resources[1], `urn:context-engine:session:slug:${slug === 'general' ? '' : slug}`);
        assert.deepEqual(validateSiweResources({ siwe, request: new Request(url), config, targetSlug: slug }), { ok: true });
        return json({ token: 'e30.sig', exp: 9999999999 });
      },
    });
    await client.login();
    assert.deepEqual(calls, ['/auth/nonce', '/auth/login']);
    assert.equal(client.config.networkChainId, 11155420);
  }
});

test('signs in only as a trusted origin the session allows', () => {
  assert.equal(resolveLoginOrigin({}, TRUSTED), 'https://contextengine.sh');
  assert.equal(resolveLoginOrigin({ allowOrigins: ['https://www.contextengine.sh', 'https://evil.example'] }, TRUSTED), 'https://www.contextengine.sh');
  assert.throws(() => resolveLoginOrigin({ allowOrigins: ['https://app.third-party.example'] }, TRUSTED), /Ask the session admin to allow https:\/\/contextengine.sh/);
});

test('sign-in messages expire after ten minutes and carry the Worker and session', async () => {
  const wallet = ethers.Wallet.createRandom();
  let message = '';
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (path === '/session-config') return json({ sessionSlug: 's', config: { sessionId: SESSION_ID } });
    if (path === '/auth/nonce') return json({ nonce: 'n1abcdefgh' });
    message = JSON.parse(init.body).message;
    return json({ token: 'e30.sig', exp: 9999999999 });
  };
  const client = createWorkerClient({ workerOrigin: 'https://w.example.dev', slug: 's', trustedOrigins: TRUSTED, wallet, fetchImpl, now: () => Date.parse('2026-10-16T12:00:00.000Z') });
  await client.login();
  assert.match(message, /Issued At: 2026-10-16T12:00:00.000Z\nExpiration Time: 2026-10-16T12:10:00.000Z\n/);
  assert.match(message, /Resources:\n- https:\/\/w\.example\.dev\n- urn:context-engine:session:id:0x00112233445566778899aabbccddeeff$/);
});

test('too many sign-ins reads as sign-ins, not a blockchain nonce; other limits keep the Worker’s words', async () => {
  let nonceRefusal = { error: 'Too many nonce requests. Try again shortly.' };
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname;
    if (path === '/session-config') return json({ sessionSlug: 's', config: { sessionId: SESSION_ID } });
    return json(path === '/auth/nonce' ? nonceRefusal : { error: 'Too many uploads.' }, 429);
  };
  const client = createWorkerClient({ workerOrigin: 'https://w.example.dev', slug: 's', trustedOrigins: TRUSTED, wallet: ethers.Wallet.createRandom(), fetchImpl });
  const signIn = await client.login().then(() => '', (error) => error.message);
  assert.equal(signIn, 'Too many sign-ins for this agent or its network in the last minute. Wait about a minute, then try again; anything that needed the sign-in was not sent.');
  assert.doesNotMatch(signIn, /nonce/i);
  // A busy coordinator is not a sign-in limit, and says so.
  nonceRefusal = { error: 'Authorization state coordination is unavailable.' };
  assert.match(await client.login().then(() => '', (error) => error.message), /Authorization state coordination is unavailable/);
  const other = await client.request('/storage/upload', { method: 'POST', body: {} }).then(() => '', (error) => error.message);
  assert.equal(other, 'Rate limited by the Worker (Too many uploads.). Wait a minute and retry.');
});

test('a sign-in the Worker has ended makes the next config read fresh', async () => {
  let configs = 0;
  let stale = false;
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (path === '/session-config') { configs += 1; return json({ sessionSlug: 's', config: { sessionId: SESSION_ID, round: configs } }); }
    if (path === '/auth/nonce') return json({ nonce: 'n1abcdefgh' });
    if (path === '/auth/login') return json({ token: 'e30.sig', exp: 9999999999 });
    if (stale) { stale = false; return json({ error: 'Token is stale.' }, 401); }
    return json({ items: [], listComplete: true });
  };
  const client = createWorkerClient({ workerOrigin: 'https://w.example.dev', slug: 's', trustedOrigins: TRUSTED, wallet: ethers.Wallet.createRandom(), fetchImpl });
  await client.login();
  await client.refreshConfig();
  assert.equal(configs, 1);
  stale = true;
  await client.listAll('questions');
  assert.equal((await client.refreshConfig()).round, 2);
});

test('a private session that did not count an ended sign-in is read again after signing in afresh', async () => {
  let tokens = 0;
  const live = new Set();
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname;
    const bearer = new Headers(init.headers).get('authorization') || '';
    if (path === '/auth/nonce') return json({ nonce: 'n1abcdefgh' });
    if (path === '/auth/login') { tokens += 1; live.add(`Bearer e30.sig${tokens}`); return json({ token: `e30.sig${tokens}`, exp: 9999999999 }); }
    return live.has(bearer)
      ? json({ sessionSlug: 's', config: { sessionId: SESSION_ID, sessionName: 'Whole' } })
      : json({ sessionSlug: 's', privateSession: 'invite_required', signedIn: !bearer ? undefined : false, config: { sessionId: SESSION_ID } });
  };
  const client = createWorkerClient({ workerOrigin: 'https://w.example.dev', slug: 's', trustedOrigins: TRUSTED, wallet: ethers.Wallet.createRandom(), fetchImpl });
  await client.login();
  assert.equal((await client.loadConfig()).sessionName, 'Whole');
  live.clear(); // An admin's change ends every sign-in.
  assert.equal((await client.loadConfig()).sessionName, 'Whole');
  assert.equal(client.privateSession, '');
  assert.equal(tokens, 2);
  // A sign-in the session counts but doesn't admit is not renewed.
  const before = tokens;
  const outsider = async (url, init) => (new URL(url).pathname === '/session-config'
    ? json({ sessionSlug: 's', privateSession: 'invite_required', signedIn: true, config: { sessionId: SESSION_ID } })
    : fetchImpl(url, init));
  const other = createWorkerClient({ workerOrigin: 'https://w.example.dev', slug: 's', trustedOrigins: TRUSTED, wallet: ethers.Wallet.createRandom(), fetchImpl: outsider });
  await other.login();
  await other.loadConfig();
  assert.equal(other.privateSession, 'invite_required');
  assert.equal(tokens, before + 1);
  // A Worker that never counts the sign-in gets one more try, not a loop.
  const refusing = async (url, init) => (new URL(url).pathname === '/session-config'
    ? json({ sessionSlug: 's', privateSession: 'invite_required', signedIn: false, config: { sessionId: SESSION_ID } })
    : fetchImpl(url, init));
  const stuck = createWorkerClient({ workerOrigin: 'https://w.example.dev', slug: 's', trustedOrigins: TRUSTED, wallet: ethers.Wallet.createRandom(), fetchImpl: refusing });
  await stuck.login();
  const signIns = tokens;
  await stuck.loadConfig();
  assert.equal(tokens, signIns + 1);
});

test('refuses redirects and oversized responses', async () => {
  const wallet = ethers.Wallet.createRandom();
  const redirecting = createWorkerClient({
    workerOrigin: 'https://w.example.dev',
    slug: 's',
    trustedOrigins: TRUSTED,
    wallet,
    fetchImpl: async (_url, init) => {
      assert.equal(init.redirect, 'error');
      return new Response(null, { status: 308, headers: { Location: 'http://169.254.169.254/' } });
    },
  });
  await assert.rejects(redirecting.loadConfig(), /redirect/);
  const huge = createWorkerClient({
    workerOrigin: 'https://w.example.dev',
    slug: 's',
    trustedOrigins: TRUSTED,
    wallet,
    fetchImpl: async () => new Response('x'.repeat(9 * 1024 * 1024)),
  });
  await assert.rejects(huge.loadConfig(), /too large/);
});

test('stops listing at the item cap and reports the list as incomplete', async () => {
  const wallet = ethers.Wallet.createRandom();
  let pages = 0;
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname;
    if (path === '/session-config') return json({ sessionSlug: 's', config: { sessionId: SESSION_ID } });
    if (path === '/auth/nonce') return json({ nonce: 'n1abcdefgh' });
    if (path === '/auth/login') return json({ token: 'e30.sig', exp: 9999999999 });
    pages += 1;
    return json({ items: Array.from({ length: 100 }, (_, index) => ({ storageRef: { id: `${pages}-${index}` } })), cursor: String(pages), listComplete: false });
  };
  const client = createWorkerClient({ workerOrigin: 'https://w.example.dev', slug: 's', trustedOrigins: TRUSTED, wallet, fetchImpl });
  const { items, complete } = await client.listAll('responses', { maxItems: 250 });
  assert.equal(items.length, 250);
  assert.equal(complete, false);
  assert.equal(pages, 3);
});

for (const action of ['upload', 'join', 'faucet', 'arweave']) test(`${action}: cancellation while signing in prevents the write`, async () => {
  const controller = new AbortController();
  const writes = [];
  const client = createWorkerClient({ workerOrigin: 'https://w.example.dev', slug: 's', trustedOrigins: TRUSTED,
    wallet: ethers.Wallet.createRandom(), fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      if (path === '/session-config') return json({ sessionSlug: 's', config: { sessionId: SESSION_ID } });
      if (path === '/auth/nonce') return json({ nonce: 'n1abcdefgh' });
      if (path === '/auth/login') { controller.abort(); return json({ token: 'e30.sig', exp: 9999999999 }); }
      writes.push(path); return json({ id: 'stored' });
    } });
  const operation = action === 'upload' ? client.upload({ resource: 'responses', data: {}, signal: controller.signal })
    : action === 'join' ? client.joinGroup('fixture', { signal: controller.signal })
      : client.request(action === 'faucet' ? '/' : '/arweave/upload', { method: 'POST', auth: true, body: {}, signal: controller.signal });
  await assert.rejects(operation, /Stopped/);
  assert.deepEqual(writes, []);
});

test('a batch read returns each record as a single read would, and leaves the rest to single reads', async () => {
  const sent = [];
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (path === '/session-config') return json({ sessionSlug: 's', config: { sessionId: SESSION_ID } });
    if (path === '/auth/nonce') return json({ nonce: 'n1abcdefgh' });
    if (path === '/auth/login') return json({ token: 'e30.sig', exp: 9999999999 });
    sent.push({ path, ids: JSON.parse(init.body).ids });
    return json({
      items: [
        { id: 'json', status: 200, text: '{"answer":"Agree"}' },
        { id: 'wrapped', status: 200, text: JSON.stringify('{"answer":"Unsure"}') },
        { id: 'prose', status: 200, text: 'not json' },
        { id: 'binary', status: 415, error: 'This item is not text; read it on its own.' },
        { id: 'gone', status: 404, error: 'Not found.' },
        { id: 'large', status: 200, text: JSON.stringify({ text: 'x'.repeat(256 * 1024) }) },
      ],
    });
  };
  const client = createWorkerClient({ workerOrigin: 'https://w.example.dev', slug: 's', trustedOrigins: TRUSTED, wallet: ethers.Wallet.createRandom(), fetchImpl });
  const ids = ['json', 'wrapped', 'prose', 'binary', 'gone', 'large', 'left-out'];
  assert.deepEqual(await client.readBatch(ids), [
    { id: 'json', status: 200, record: { answer: 'Agree' } },
    { id: 'wrapped', status: 200, record: { answer: 'Unsure' } },
    { id: 'prose', status: 200, record: null },
    { id: 'binary', status: 415 },
    { id: 'gone', status: 404 },
    // Larger than a single read takes, so it is read on its own and refused there as before.
    { id: 'large', status: 413 },
    { id: 'left-out', status: 0 },
  ]);
  assert.deepEqual(sent, [{ path: '/storage/read-batch', ids }]);
});

test('a client opened to read sends reads without a sign-in and refuses every change before it is sent', async () => {
  const calls = [];
  const client = createWorkerClient({
    workerOrigin: 'https://w.example.workers.dev', slug: 'forum-a', trustedOrigins: ['https://contextengine.sh'], signedOut: true,
    wallet: { address: '0x00000000000000000000000000000000000000aa', signMessage: async () => { throw new Error('never signs'); } },
    fetchImpl: async (url, init = {}) => {
      calls.push({ path: new URL(url).pathname, method: init.method || 'GET', headers: new Headers(init.headers) });
      return Response.json({ items: [], listComplete: true });
    },
  });
  await client.listAll('questions');
  await client.readBatch(['cf:one']);
  assert.deepEqual(calls.map((call) => [call.method, call.path]), [['GET', '/storage/list'], ['POST', '/storage/read-batch']]);
  assert.ok(calls.every((call) => !call.headers.get('authorization') && call.headers.get('x-session-slug') === 'forum-a'));
  for (const change of [
    () => client.upload({ resource: 'responses', data: '{}' }),
    () => client.uploadForm(new FormData()),
    () => client.contextAction({ action: 'add-link' }),
    () => client.joinGroup('salon', { secret: 'c0'.repeat(16) }),
    () => client.leaveGroup('salon'),
    () => client.request('/session-agent/ask', { method: 'POST', auth: true, body: { question: 'x' } }),
    () => client.login(),
  ]) {
    await assert.rejects(change(), /opened to read without joining/);
  }
  assert.equal(calls.length, 2);
});

test('a sign-in code in a form field or a text file is never sent', async () => {
  const calls = [];
  const client = createWorkerClient({
    workerOrigin: 'https://w.example.workers.dev', slug: 'forum-a', trustedOrigins: TRUSTED, sessionId: SESSION_ID,
    wallet: ethers.Wallet.createRandom(),
    fetchImpl: async (url) => { calls.push(new URL(url).pathname); return json({}); },
  });
  // Made up, in the shape the Worker issues.
  const code = `cesi_${'aB3'.repeat(14)}x`;
  const note = new FormData();
  note.append('file', new Blob([`# Note\nOpen ${code} now`], { type: 'text/markdown' }), 'note.md');
  const named = new FormData();
  named.append('file', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'a.pdf');
  named.append('tags', JSON.stringify([{ name: 'CE-DocName', value: code }]));
  for (const form of [note, named]) {
    await assert.rejects(client.uploadForm(form), /sign-in link where other people could read it/);
  }
  assert.deepEqual(calls, []);
});

test('a sign-in reply that names another session is refused, and its token is not kept', async () => {
  const OTHER_ID = '0xffeeddccbbaa99887766554433221100';
  let nonceReply = {};
  let loginReply = {};
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname;
    if (path === '/session-config') return json({ sessionSlug: 's', config: { sessionId: SESSION_ID } });
    if (path === '/auth/nonce') return json({ nonce: 'n1abcdefgh', ...nonceReply });
    return json({ token: 'eyJzdWIiOiJ4In0.sig', exp: 9999999999, ...loginReply });
  };
  const client = createWorkerClient({ workerOrigin: 'https://w.example.dev', slug: 's', trustedOrigins: TRUSTED, wallet: ethers.Wallet.createRandom(), fetchImpl });
  const signIn = () => client.login().then(() => 'signed in', (error) => error.message);
  for ([nonceReply, loginReply] of [
    [{ sessionSlug: 's', sessionId: OTHER_ID }, {}],
    [{ sessionSlug: 'other', sessionId: SESSION_ID }, {}],
    [{}, { sessionSlug: 'other', sessionId: SESSION_ID }],
    [{}, { sessionSlug: 's', sessionId: OTHER_ID }],
  ]) {
    assert.equal(await signIn(), 'The Worker answered for a different session.');
    assert.deepEqual(client.tokenClaims, {});
  }
  // The same session, named or not, as a Worker names it only for a session whose identity it holds.
  for ([nonceReply, loginReply] of [[{}, {}], [{ sessionSlug: 's', sessionId: SESSION_ID.toUpperCase().replace('0X', '0x') }, { sessionSlug: 'S', sessionId: SESSION_ID }]]) {
    assert.equal(await signIn(), 'signed in');
    assert.deepEqual(client.tokenClaims, { sub: 'x' });
  }
});

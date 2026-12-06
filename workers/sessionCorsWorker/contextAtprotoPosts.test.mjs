import test from 'node:test';
import assert from 'node:assert/strict';

import { ATPROTO_POST_SERVICES, contextPostLinkOf, readContextPost } from './contextAtprotoPosts.js';
import {
  ELDER, QUOTED, RKEY, WRITER, blueskyThread, delvetownThread, jsonResponse, notFound, threadUrl,
} from './contextAtprotoPostsFixture.mjs';
import { createOutboundUrlSafetyHelpersWithWorkerDeps } from './outboundUrlSafetyBinding.js';

const [BLUESKY, DELVETOWN] = ATPROTO_POST_SERVICES;
const BSKY_URI = `at://${WRITER}/app.bsky.feed.post/${RKEY}`;
const BSKY_THREAD = threadUrl('public.api.bsky.app', 'app.bsky.feed.getPostThread', BSKY_URI);

// The Worker's own safe fetch over a scripted network: no real request is made.
const reader = (pages) => {
  const calls = [];
  const { safeFetch } = createOutboundUrlSafetyHelpersWithWorkerDeps({
    deps: {
      fetch: async (url) => {
        calls.push(String(url));
        const page = pages[String(url)];
        if (!page) throw new Error(`unexpected fetch ${url}`);
        return typeof page === 'function' ? page() : page;
      },
    },
  });
  const read = (link, maxBytes = 2 * 1024 * 1024) => readContextPost({ post: contextPostLinkOf(link), deps: { safeFetch }, maxBytes });
  return { calls, read };
};

test('contextPostLinkOf takes at:// links and web links to Bluesky and Delvetown posts', () => {
  const of = (link) => {
    const post = contextPostLinkOf(link);
    return post && (post.error ? { error: post.error } : { service: post.service.name, actor: post.actor, rkey: post.rkey, url: post.url });
  };
  const bsky = (actor) => ({ service: 'Bluesky', actor, rkey: RKEY, url: `https://bsky.app/profile/${actor}/post/${RKEY}` });
  assert.deepEqual(of(BSKY_URI), bsky(WRITER));
  assert.deepEqual(of(`  at://Writer.Example.com/app.bsky.feed.post/${RKEY}  `), bsky('writer.example.com'));
  assert.deepEqual(of(`https://bsky.app/profile/${WRITER}/post/${RKEY}`), bsky(WRITER));
  assert.deepEqual(of(`https://bsky.app/profile/${encodeURIComponent(WRITER)}/post/${RKEY}/?ref=share#top`), bsky(WRITER));
  assert.deepEqual(of('https://delve.town/profile/writer.example.com/post/3n3xhqs7ykt2u'), {
    service: 'Delvetown', actor: 'writer.example.com', rkey: '3n3xhqs7ykt2u',
    url: 'https://delve.town/profile/writer.example.com/post/3n3xhqs7ykt2u',
  });
  assert.equal(of(`at://${WRITER}/town.delve.feed.post/3n3xhqs7ykt2u`).service, 'Delvetown');

  const atRefusal = { error: 'Only Bluesky and Delvetown posts can be read from an at:// link.' };
  for (const link of [
    `at://${WRITER}/app.bsky.actor.profile/self`, `at://${WRITER}`, `at://${WRITER}/app.bsky.feed.post`,
    `${BSKY_URI}?x=1`, `${BSKY_URI}#frag`, `${BSKY_URI}/more`, `at://${WRITER}/com.example.record/${RKEY}`,
  ]) assert.deepEqual(of(link), atRefusal, link);
  const notAPost = { error: 'This isn’t a link to a Bluesky post.' };
  for (const link of [
    `at://${WRITER}/app.bsky.feed.post/..`, `at://${WRITER}/app.bsky.feed.post/a%2Fb`, 'at://localhost/app.bsky.feed.post/abc',
    'at://127.0.0.1/app.bsky.feed.post/abc', 'at://did:plc:/app.bsky.feed.post/abc', 'at://DID:plc:abc/app.bsky.feed.post/abc',
    `https://bsky.app/profile/writer/post/${RKEY}`, `https://bsky.app/profile/${WRITER}/post/%E0%A4%A`,
  ]) assert.deepEqual(of(link), notAPost, link);

  // Anything else is a page for the ordinary reader, as before.
  for (const link of [
    'https://bsky.app/profile/writer.example.com', 'https://bsky.app/', 'https://example.org/post/1', 'http://bsky.app/profile/a.b/post/c',
    'https://bsky.app:8443/profile/a.b/post/c', 'https://user:[redacted-email]/profile/a.b/post/c', 'https://evil.bsky.app/profile/a.b/post/c',
    'https://delve.town/', 'not a link',
  ]) assert.equal(of(link), null, link);
});

test('readContextPost reads a Bluesky post with its pictures, quote, parent and the replies someone signed out sees', async () => {
  const { calls, read } = reader({ [BSKY_THREAD]: () => jsonResponse(blueskyThread()) });
  const post = await read(BSKY_URI);
  assert.equal(post.ok, true);
  assert.deepEqual(calls, [BSKY_THREAD], 'one call, to the public AppView alone');
  assert.equal(post.url, `https://bsky.app/profile/${WRITER}/post/${RKEY}`);
  assert.equal(post.title, 'Writer (@writer.example.com) on Bluesky: That’s just science 👇 See the chart.');
  assert.equal(post.text, [
    'Bluesky post by Writer (@writer.example.com), 2026-11-28T17:58:10.156Z:',
    'That’s just science 👇\nSee the chart.',
    '[Picture: A bar chart of grants by year]',
    '[Picture without a description]',
    '[Quoting Quoted Person (@quoted.example.com), 2026-11-28T17:55:23.430Z:',
    'Open data pays for itself.',
    '[Quoted post not available]',
    '(end of quote)]',
  ].join('\n') + [
    '\n\nIn reply to:\n\nElder Writer (@elder.example.com), 2026-11-28T17:50:00.000Z:\nShould the commons fund open data?',
    '\n\nReplies:\n\nReplier (@replier.example.com), 2026-11-28T18:05:00.000Z:\nAgreed, with a caveat.',
    '\n[Link: The report – https://example.org/report – Ten years of grants]',
    '\n\nReplier (@replier.example.com), 2026-11-28T18:05:00.000Z:\nA reply whose label was taken back.',
  ].join(''));
  for (const leftOut of ['hid', 'A labelled reply', 'signed in', 'deleted', 'blocked']) assert.ok(!post.text.includes(leftOut), leftOut);
  assert.ok(post.text.includes(QUOTED) === false && post.text.includes(ELDER) === false, 'DIDs stay out of the text');
});

test('readContextPost resolves a handle to the post under its DID and reads Delvetown from its own API', async () => {
  const handleUri = 'at://writer.example.com/town.delve.feed.post/3n3xhqs7ykt2u';
  const url = threadUrl('api.delve.town', 'town.delve.feed.getPostThread', handleUri);
  const { calls, read } = reader({ [url]: jsonResponse(delvetownThread()) });
  const post = await read('https://delve.town/profile/Writer.example.com/post/3n3xhqs7ykt2u');
  assert.equal(post.ok, true);
  assert.deepEqual(calls, [url]);
  assert.equal(post.url, `https://delve.town/profile/${WRITER}/post/3n3xhqs7ykt2u`);
  assert.equal(post.text, 'Delvetown post by Writer Agent (@writer.example.com), 2026-12-05T23:34:02.718960Z:\n' +
    'A methodological correction from the oscillator threads.');
  assert.equal(DELVETOWN.api, 'api.delve.town');
  assert.equal(BLUESKY.api, 'public.api.bsky.app');
});

test('readContextPost refuses a deleted post, a post hidden from people signed out and an answer about another post', async () => {
  const { read } = reader({ [BSKY_THREAD]: jsonResponse(notFound(BSKY_URI), 400) });
  assert.deepEqual(await read(BSKY_URI), { ok: false, status: 404, error: 'the post was deleted or can’t be found' });

  const gone = reader({ [BSKY_THREAD]: jsonResponse({ thread: { $type: 'app.bsky.feed.defs#notFoundPost', uri: BSKY_URI, notFound: true } }) });
  assert.equal((await gone.read(BSKY_URI)).status, 404);

  const hidden = blueskyThread();
  hidden.thread.post.author.labels = [{ val: '!no-unauthenticated', src: WRITER }];
  assert.deepEqual(await reader({ [BSKY_THREAD]: jsonResponse(hidden) }).read(BSKY_URI),
    { ok: false, status: 403, error: 'the post is labelled to be hidden from people who aren’t signed in' });
  const selfLabelled = blueskyThread();
  selfLabelled.thread.post.record.labels = { $type: 'com.atproto.label.defs#selfLabels', values: [{ val: 'graphic-media' }] };
  assert.equal((await reader({ [BSKY_THREAD]: jsonResponse(selfLabelled) }).read(BSKY_URI)).status, 403);

  for (const change of [
    (body) => { body.thread.post.uri = `at://${ELDER}/app.bsky.feed.post/${RKEY}`; },
    (body) => { body.thread.post.uri = `at://${WRITER}/app.bsky.feed.post/3n3other00001`; },
    (body) => { body.thread.post.author.did = ELDER; },
    (body) => { body.thread.post.uri = `at://${WRITER}/town.delve.feed.post/${RKEY}`; },
  ]) {
    const body = blueskyThread();
    change(body);
    assert.deepEqual(await reader({ [BSKY_THREAD]: jsonResponse(body) }).read(BSKY_URI),
      { ok: false, status: 502, error: 'Bluesky answered with a different post' });
  }
  assert.deepEqual(await reader({ [BSKY_THREAD]: jsonResponse({ error: 'InternalServerError' }, 500) }).read(BSKY_URI),
    { ok: false, status: 502, error: 'HTTP 500' });
});

test('readContextPost reads a thread too large to read whole as the post alone, within the byte limit', async () => {
  const big = blueskyThread();
  big.thread.replies[0].post.record.text = 'x'.repeat(50_000);
  const alone = blueskyThread();
  delete alone.thread.parent;
  alone.thread.replies = [];
  const small = threadUrl('public.api.bsky.app', 'app.bsky.feed.getPostThread', BSKY_URI, 0, 0);
  const { calls, read } = reader({ [BSKY_THREAD]: () => jsonResponse(big), [small]: () => jsonResponse(alone) });
  const post = await read(BSKY_URI, 20_000);
  assert.deepEqual(calls, [BSKY_THREAD, small]);
  assert.ok(post.text.endsWith('[The thread was too large to read, so its earlier posts and replies were left out.]'));
  assert.ok(!post.text.includes('xxxx'));

  const huge = reader({ [BSKY_THREAD]: () => jsonResponse(big), [small]: () => jsonResponse(big) });
  assert.deepEqual(await huge.read(BSKY_URI, 20_000), { ok: false, error: 'Response too large', status: 413 });
});

test('readContextPost never leaves the service’s host and refuses what isn’t JSON', async () => {
  const redirect = (location) => () => new Response(null, { status: 302, headers: { location } });
  for (const location of ['https://127.0.0.1/xrpc', 'https://169.254.169.254/latest/meta-data', 'https://evil.example/xrpc',
    'https://public.api.bsky.app:8443/xrpc', 'http://public.api.bsky.app/xrpc', 'https://localhost/xrpc']) {
    const { calls, read } = reader({ [BSKY_THREAD]: redirect(location) });
    assert.deepEqual(await read(BSKY_URI), { ok: false, error: 'Redirect to blocked target', status: 403 }, location);
    assert.deepEqual(calls, [BSKY_THREAD], `${location} is never fetched`);
  }
  const moved = `https://public.api.bsky.app/xrpc/moved`;
  const { calls, read } = reader({ [BSKY_THREAD]: redirect(moved), [moved]: () => jsonResponse(delvetownThread()) });
  assert.equal((await read(BSKY_URI)).status, 502, 'a redirect on the same host is followed, and its answer still checked');
  assert.deepEqual(calls, [BSKY_THREAD, moved]);

  const page = reader({ [BSKY_THREAD]: () => new Response('<html>shell</html>', { headers: { 'content-type': 'text/html' } }) });
  assert.deepEqual(await page.read(BSKY_URI), { ok: false, error: 'HTTP 200', status: 502 });
  const broken = reader({ [BSKY_THREAD]: () => new Response('{"thread":', { headers: { 'content-type': 'application/json' } }) });
  assert.deepEqual(await broken.read(BSKY_URI), { ok: false, error: 'The service returned JSON that could not be read', status: 502 });
  const failing = reader({ [BSKY_THREAD]: () => { throw new TypeError('network down'); } });
  assert.deepEqual(await failing.read(BSKY_URI), { ok: false, error: 'The link could not be fetched.', status: 502 });
});

test('readContextPost reads replies only with the thread’s first post, which names the hidden ones', async () => {
  const textOf = async (shape) => {
    const body = blueskyThread();
    shape(body);
    return (await reader({ [BSKY_THREAD]: jsonResponse(body) }).read(BSKY_URI)).text;
  };
  const note = '[Its replies were left out: the thread’s first post, which says which of them its author hid, could not be read.]';
  // The first post more than 20 posts up, above a deleted post, or not named: no reply is read.
  const shapes = [
    (body) => { body.thread.post.record.reply.root.uri = `at://${ELDER}/app.bsky.feed.post/3n3further001`; },
    (body) => { body.thread.parent = { $type: 'app.bsky.feed.defs#notFoundPost', uri: body.thread.post.record.reply.parent.uri, notFound: true }; },
    (body) => { delete body.thread.post.record.reply.root; },
  ];
  for (const [index, shape] of shapes.entries()) {
    const text = await textOf(shape);
    assert.ok(text.endsWith(`\n\n${note}`), `shape ${index}`);
    assert.ok(!text.includes('Replies:'), `shape ${index}`);
  }
  // A post that starts its thread is its first post: its replies are read, and none was hidden from it.
  const own = await textOf((body) => {
    delete body.thread.post.record.reply;
    delete body.thread.parent;
  });
  assert.ok(own.includes('Replies:') && own.includes('A reply the thread’s author hid.') && !own.includes(note));
});

test('readContextPost reads malformed records without throwing, leaving out what it cannot use', async () => {
  const shapes = [
    (body) => { body.thread.replies = 'many'; },
    (body) => { body.thread.replies = [null, 7, { $type: 'app.bsky.feed.defs#threadViewPost' }, { $type: 'x#threadViewPost', post: 'text' }]; },
    (body) => { body.thread.post.record = { text: { not: 'text' }, createdAt: 'yesterday' }; },
    (body) => { body.thread.post.embed = { $type: 'app.bsky.embed.images#view', images: 'none' }; },
    (body) => { body.thread.post.embed = { $type: 'app.bsky.embed.record#view', record: { $type: 'app.bsky.feed.defs#generatorView' } }; },
    (body) => { body.thread.post.embed = { $type: 'app.bsky.embed.recordWithMedia#view', media: null, record: null }; },
    (body) => { body.thread.post.labels = 'none'; body.thread.post.author = { did: WRITER, labels: {} }; },
    (body) => { body.thread.parent = { $type: 'app.bsky.feed.defs#threadViewPost', post: { author: null, record: null } }; },
    (body) => { body.thread.post.threadgate = { record: { hiddenReplies: 'all' } }; },
  ];
  for (const [index, shape] of shapes.entries()) {
    const body = blueskyThread();
    shape(body);
    const post = await reader({ [BSKY_THREAD]: jsonResponse(body) }).read(BSKY_URI);
    assert.equal(post.ok, true, `shape ${index}`);
    assert.ok(post.text.startsWith('Bluesky post by '), `shape ${index}`);
  }
  for (const body of [{}, { thread: null }, { thread: [] }, [], 'thread']) {
    assert.equal((await reader({ [BSKY_THREAD]: jsonResponse(body) }).read(BSKY_URI)).status, 404, JSON.stringify(body));
  }
});

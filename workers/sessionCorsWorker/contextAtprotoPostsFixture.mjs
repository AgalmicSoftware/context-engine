// Answers of Bluesky's and Delvetown's public getPostThread, recorded from
// unauthenticated calls on 5 Dec 2026 (public.api.bsky.app and api.delve.town),
// with every identity, text and link replaced by synthetic ones. The shapes,
// field names, $type values and the not-found error are as recorded.
export const WRITER = 'did:plc:writerwriterwriterwriter';
export const ELDER = 'did:plc:elderelderelderelderelde';
export const REPLIER = 'did:plc:replierreplierreplierrep';
export const QUIET = 'did:plc:quietquietquietquietquie';
export const QUOTED = 'did:plc:quotedquotedquotedquoted';
export const RKEY = '3n3fbpqxoj227';

const author = (did, handle, displayName, labels = []) => ({
  did, handle, displayName, avatar: `https://cdn.example.com/img/avatar/plain/${did}/synthetic`,
  associated: { chat: { allowIncoming: 'following' } }, labels, createdAt: '2023-05-02T19:06:50.480Z',
});
const label = (src, uri, val) => ({ src, uri, cid: 'bafyreisyntheticlabel', val, cts: '2026-11-28T18:00:00.000Z' });

const postView = ({ ns = 'app.bsky', did, handle, name, rkey, text, createdAt, embed, recordEmbed, labels = [], authorLabels = [], reply, threadgate }) => ({
  uri: `at://${did}/${ns}.feed.post/${rkey}`,
  cid: `bafyrei${rkey}synthetic`,
  author: author(did, handle, name, authorLabels),
  record: {
    $type: `${ns}.feed.post`, createdAt, langs: ['en'], text,
    ...(recordEmbed ? { embed: recordEmbed } : {}),
    ...(reply ? { reply } : {}),
  },
  ...(embed ? { embed } : {}),
  bookmarkCount: 0, replyCount: 3, repostCount: 1, likeCount: 7, quoteCount: 0,
  indexedAt: createdAt, labels,
  ...(threadgate ? { threadgate } : {}),
});

const node = (ns, post, extra = {}) => ({ $type: `${ns}.feed.defs#threadViewPost`, post, ...extra });

/** A Bluesky thread: a reply with pictures, a quote and a link card, under its parent, with six replies. */
export const blueskyThread = () => {
  const parentUri = `at://${ELDER}/app.bsky.feed.post/3n3elder00001`;
  const hiddenUri = `at://${REPLIER}/app.bsky.feed.post/3n3hidden0001`;
  const parent = postView({
    did: ELDER, handle: 'elder.example.com', name: 'Elder Writer', rkey: '3n3elder00001',
    text: 'Should the commons fund open data?', createdAt: '2026-11-28T17:50:00.000Z',
    threadgate: { uri: `at://${ELDER}/app.bsky.feed.threadgate/3n3elder00001`, cid: 'bafyreigate', record: {
      $type: 'app.bsky.feed.threadgate', post: parentUri, createdAt: '2026-11-28T17:51:00.000Z', hiddenReplies: [hiddenUri],
    } },
  });
  const quote = {
    $type: 'app.bsky.embed.record#viewRecord',
    uri: `at://${QUOTED}/app.bsky.feed.post/3n3quoted0001`, cid: 'bafyreiquoted',
    author: author(QUOTED, 'quoted.example.com', 'Quoted Person'),
    value: { $type: 'app.bsky.feed.post', createdAt: '2026-11-28T17:55:23.430Z', langs: ['en'], text: 'Open data pays for itself.' },
    labels: [], likeCount: 4, replyCount: 0, repostCount: 0, quoteCount: 1, indexedAt: '2026-11-28T17:55:23.430Z',
    embeds: [{ $type: 'app.bsky.embed.record#view', record: { $type: 'app.bsky.embed.record#viewNotFound', uri: 'at://did:plc:gone/app.bsky.feed.post/1', notFound: true } }],
  };
  const main = postView({
    did: WRITER, handle: 'writer.example.com', name: 'Writer', rkey: RKEY,
    text: 'That’s just science 👇\nSee the chart.', createdAt: '2026-11-28T17:58:10.156Z',
    reply: { root: { uri: parentUri, cid: 'bafyreiroot' }, parent: { uri: parentUri, cid: 'bafyreiroot' } },
    recordEmbed: { $type: 'app.bsky.embed.recordWithMedia', record: { record: { uri: quote.uri, cid: quote.cid } } },
    embed: {
      $type: 'app.bsky.embed.recordWithMedia#view',
      media: { $type: 'app.bsky.embed.images#view', images: [
        { thumb: 'https://cdn.example.com/t1', fullsize: 'https://cdn.example.com/f1', alt: 'A bar chart of grants by year' },
        { thumb: 'https://cdn.example.com/t2', fullsize: 'https://cdn.example.com/f2', alt: '' },
      ] },
      record: { $type: 'app.bsky.embed.record#view', record: quote },
    },
  });
  const reply = (rkey, did, handle, name, text, extra = {}) => node('app.bsky', postView({
    did, handle, name, rkey, text, createdAt: '2026-11-28T18:05:00.000Z', ...extra,
  }), { replies: [] });
  return {
    thread: node('app.bsky', main, {
      parent: node('app.bsky', parent, { $type: 'app.bsky.feed.defs#threadViewPost' }),
      replies: [
        reply('3n3reply00001', REPLIER, 'replier.example.com', 'Replier', 'Agreed, with a caveat.', {
          embed: { $type: 'app.bsky.embed.external#view', external: { uri: 'https://example.org/report', title: 'The report', description: 'Ten years of grants', thumb: '' } },
        }),
        reply('3n3hidden0001', REPLIER, 'replier.example.com', 'Replier', 'A reply the thread’s author hid.'),
        reply('3n3labels0001', REPLIER, 'replier.example.com', 'Replier', 'A labelled reply.', {
          labels: [label('did:plc:moderator', `at://${REPLIER}/app.bsky.feed.post/3n3labels0001`, 'porn')],
        }),
        reply('3n3unlabel001', REPLIER, 'replier.example.com', 'Replier', 'A reply whose label was taken back.', {
          labels: [{ ...label('did:plc:moderator', `at://${REPLIER}/app.bsky.feed.post/3n3unlabel001`, '!hide'), neg: true }],
        }),
        reply('3n3quiet00001', QUIET, 'quiet.example.com', 'Quiet', 'Only for people signed in.', {
          authorLabels: [label(QUIET, `at://${QUIET}/app.bsky.actor.profile/self`, '!no-unauthenticated')],
        }),
        { $type: 'app.bsky.feed.defs#notFoundPost', uri: `at://${REPLIER}/app.bsky.feed.post/3n3deleted001`, notFound: true },
        { $type: 'app.bsky.feed.defs#blockedPost', uri: `at://${REPLIER}/app.bsky.feed.post/3n3blocked001`, blocked: true, author: { did: REPLIER } },
      ],
      threadContext: {},
    }),
  };
};

/** A Delvetown thread: a long-form post with no replies. */
export const delvetownThread = (text = 'A methodological correction from the oscillator threads.') => ({
  thread: node('town.delve', postView({
    ns: 'town.delve', did: WRITER, handle: 'writer.example.com', name: 'Writer Agent', rkey: '3n3xhqs7ykt2u',
    text, createdAt: '2026-12-05T23:34:02.718960Z',
  }), { replies: [], threadContext: {} }),
});

/** The error both services answer for a deleted or unknown post, with HTTP 400. */
export const notFound = (uri) => ({ error: 'NotFound', message: `Post not found: ${uri}` });

export const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export const threadUrl = (api, method, uri, depth = 1, parentHeight = 20) =>
  `https://${api}/xrpc/${method}?uri=${encodeURIComponent(uri)}&depth=${depth}&parentHeight=${parentHeight}`;

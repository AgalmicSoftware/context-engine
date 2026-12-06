import { fetchReaderJson } from './fetchExecution.js';

// Posts on two atproto networks, read as context links through each network's
// public AppView, which answers without an account. Only that host is ever
// fetched: a post's own server, named in its author's DID document, could be
// any host. An at:// link to a post, or the post's page on the network's web
// app, is read with its pictures' descriptions, a post it quotes, the posts
// above it and its replies, as someone signed out sees them: a post labelled
// hidden, adult, or not for people signed out is left out, as is a reply the
// thread's author hid, and a deleted post is refused.
export const ATPROTO_POST_SERVICES = Object.freeze([
  Object.freeze({
    name: 'Bluesky', web: 'bsky.app', api: 'public.api.bsky.app',
    collection: 'app.bsky.feed.post', thread: 'app.bsky.feed.getPostThread',
  }),
  Object.freeze({
    name: 'Delvetown', web: 'delve.town', api: 'api.delve.town',
    collection: 'town.delve.feed.post', thread: 'town.delve.feed.getPostThread',
  }),
]);

const AT_LINK_ERROR = 'Only Bluesky and Delvetown posts can be read from an at:// link.';
// atproto's DID, handle and record key syntax.
const DID = /^did:[a-z]+:[a-zA-Z0-9._:%-]*[a-zA-Z0-9._-]$/;
const HANDLE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const RKEY = /^[A-Za-z0-9._:~-]{1,512}$/;
// The post's replies, one level down, and the posts above it.
const REPLY_DEPTH = 1;
const PARENT_HEIGHT = 20;
const MAX_REPLIES = 500;
const MAX_PICTURES = 10;
const REPLIES_LEFT_OUT = '[Its replies were left out: the thread’s first post, which says which of them its author hid, could not be read.]';
// Labels under which someone signed out sees nothing of a post (atproto.com/guides/labels). On an
// account, only those about who may read it hide all it posts.
const POST_LABELS_LEFT_OUT = new Set(['!hide', '!takedown', '!no-unauthenticated', 'porn', 'sexual', 'nudity', 'graphic-media', 'gore']);
const ACCOUNT_LABELS_LEFT_OUT = new Set(['!hide', '!takedown', '!no-unauthenticated']);

const str = (value) => (typeof value === 'string' ? value : '');
const oneLine = (value, max = 300) => str(value).replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const decoded = (segment) => {
  try { return decodeURIComponent(segment); } catch { return ''; }
};

// A DID as written, or a handle in lower case; '' for neither.
const actorOf = (value) => {
  if (value.startsWith('did:')) return value.length <= 2048 && DID.test(value) ? value : '';
  const handle = value.toLowerCase();
  return HANDLE.test(handle) ? handle : '';
};

const postLink = (service, actorText, rkey) => {
  const actor = actorOf(actorText);
  if (!actor || !RKEY.test(rkey) || rkey === '.' || rkey === '..') return { error: `This isn’t a link to a ${service.name} post.` };
  return { service, actor, rkey, url: `https://${service.web}/profile/${actor}/post/${rkey}` };
};

/**
 * A link to a post this Worker reads through its network's API, as { service, actor, rkey, url } with
 * `url` the post's web page; { error } for an at:// link it can't read; null for any other link, a page
 * the ordinary reader fetches.
 */
export const contextPostLinkOf = (value) => {
  const text = str(value).trim();
  if (/^at:\/\//i.test(text)) {
    const [, authority = '', collection = '', rkey = '', rest = ''] = /^at:\/\/([^/?#]*)\/([^/?#]*)\/([^/?#]*)([\s\S]*)$/i.exec(text) || [];
    const service = ATPROTO_POST_SERVICES.find((candidate) => candidate.collection === collection);
    return service && !rest ? postLink(service, authority, rkey) : { error: AT_LINK_ERROR };
  }
  let parsed;
  try { parsed = new URL(text); } catch { return null; }
  const service = ATPROTO_POST_SERVICES.find((candidate) => candidate.web === parsed.hostname);
  if (!service || parsed.protocol !== 'https:' || parsed.port || parsed.username || parsed.password) return null;
  const [, actor = '', rkey = ''] = /^\/profile\/([^/]+)\/post\/([^/]+)\/?$/.exec(parsed.pathname) || [];
  return actor ? postLink(service, decoded(actor), decoded(rkey)) : null;
};

const labelValues = (labels) => (Array.isArray(labels) ? labels : []).filter((label) => label?.neg !== true).map((label) => label?.val);
// A post view (or a quoted post's view) someone signed out would not see.
const isLeftOut = (view) => {
  const own = [...labelValues(view?.labels), ...labelValues((view?.record || view?.value)?.labels?.values)];
  return own.some((value) => POST_LABELS_LEFT_OUT.has(value)) ||
    labelValues(view?.author?.labels).some((value) => ACCOUNT_LABELS_LEFT_OUT.has(value));
};

const who = (author) => {
  const name = oneLine(author?.displayName, 120);
  const handle = oneLine(author?.handle, 253);
  return name && handle ? `${name} (@${handle})` : name || (handle ? `@${handle}` : 'Someone');
};
const when = (value) => (Number.isFinite(Date.parse(str(value))) ? `, ${oneLine(value, 40)}` : '');
const described = (what, alt) => (oneLine(alt, 2000) ? `[${what}: ${oneLine(alt, 2000)}]` : `[${what} without a description]`);

// What a post's embed shows, as lines of text. `quoted` is set inside a quoted post, whose own
// quote is named but not opened.
const embedLines = (embed, quoted = false) => {
  const type = str(embed?.$type);
  if (type.endsWith('.images#view')) {
    return (Array.isArray(embed.images) ? embed.images : []).slice(0, MAX_PICTURES).map((image) => described('Picture', image?.alt));
  }
  if (type.endsWith('.video#view')) return [described('Video', embed.alt)];
  if (type.endsWith('.external#view')) {
    const link = embed.external || {};
    const parts = [oneLine(link.title, 300), oneLine(link.uri, 1000), oneLine(link.description, 1000)].filter(Boolean);
    return parts.length ? [`[Link: ${parts.join(' – ')}]`] : [];
  }
  if (type.endsWith('.record#view')) return quoteLines(embed.record, quoted);
  if (type.endsWith('.recordWithMedia#view')) return [...embedLines(embed.media, quoted), ...quoteLines(embed.record?.record, quoted)];
  return [];
};

const quoteLines = (record, quoted) => {
  const type = str(record?.$type);
  if (/#view(?:NotFound|Blocked|Detached)$/.test(type)) return ['[Quoted post not available]'];
  if (!type.endsWith('#viewRecord')) return [];
  if (isLeftOut(record)) return ['[Quoted post left out]'];
  if (quoted) return [`[Quoting a post by ${who(record.author)}]`];
  const embeds = (Array.isArray(record.embeds) ? record.embeds : []).slice(0, 4).flatMap((embed) => embedLines(embed, true));
  return [`[Quoting ${who(record.author)}${when(record.value?.createdAt)}:`, str(record.value?.text).trim(), ...embeds, '(end of quote)]']
    .filter(Boolean);
};

const postBlock = (post) =>
  [`${who(post.author)}${when(post.record?.createdAt)}:`, str(post.record?.text).trim(), ...embedLines(post.embed)].filter(Boolean).join('\n');

const isPostView = (node) => /#threadViewPost$/.test(str(node?.$type)) && !!node.post && typeof node.post === 'object';

// The post's text as the session's AI reads it: the post, then the posts above it, oldest first, then
// its replies. `whole` is false where the thread was too large to read with them. The replies the
// thread's author hid are named on its first post: where the answer doesn't hold that post (more than
// PARENT_HEIGHT posts up, or above a deleted one), which were hidden is unknown, so no reply is read.
const threadText = (service, thread, whole) => {
  const replyTo = thread.post.record?.reply;
  const root = replyTo ? str(replyTo.root?.uri) : str(thread.post.uri);
  let rootRead = false;
  const hidden = new Set();
  const parents = [];
  for (let node = thread, steps = 0; isPostView(node) && steps <= PARENT_HEIGHT; node = node.parent, steps += 1) {
    const gate = node.post.threadgate?.record?.hiddenReplies;
    (Array.isArray(gate) ? gate : []).forEach((uri) => hidden.add(str(uri)));
    if (root && str(node.post.uri) === root) rootRead = true;
    if (node !== thread && !isLeftOut(node.post)) parents.unshift(postBlock(node.post));
  }
  const listed = Array.isArray(thread.replies) ? thread.replies : [];
  const replies = (rootRead ? listed : []).slice(0, MAX_REPLIES)
    .filter((reply) => isPostView(reply) && !hidden.has(str(reply.post.uri)) && !isLeftOut(reply.post))
    .map((reply) => postBlock(reply.post));
  return [
    `${service.name} post by ${postBlock(thread.post)}`,
    ...(parents.length ? [`In reply to:\n\n${parents.join('\n\n')}`] : []),
    ...(replies.length ? [`Replies:\n\n${replies.join('\n\n')}`] : []),
    ...(rootRead || !listed.length ? [] : [REPLIES_LEFT_OUT]),
    ...(whole ? [] : ['[The thread was too large to read, so its earlier posts and replies were left out.]']),
  ].join('\n\n');
};

/**
 * Reads the post a link from contextPostLinkOf names: { ok, text, title, url, contentType, mediaType },
 * with `url` the post's page under its author's DID, or the failure as { ok: false, status, error }.
 * The API's answer may be `maxBytes` long; a thread longer than that is read as the post alone.
 */
export const readContextPost = async ({ post, deps, maxBytes }) => {
  const { service, actor, rkey } = post;
  const uri = `at://${actor}/${service.collection}/${rkey}`;
  const call = (depth, parentHeight) => fetchReaderJson({
    url: `https://${service.api}/xrpc/${service.thread}?uri=${encodeURIComponent(uri)}&depth=${depth}&parentHeight=${parentHeight}`,
    allowedHosts: [service.api],
    deps,
    maxBytes,
  });
  let got = await call(REPLY_DEPTH, PARENT_HEIGHT);
  const whole = got.status !== 413;
  if (!whole) got = await call(0, 0);
  if (!got.ok) return got;
  if (got.status !== 200) {
    return got.status === 400 && got.body?.error === 'NotFound'
      ? { ok: false, status: 404, error: 'the post was deleted or can’t be found' }
      : { ok: false, status: got.status >= 500 ? 502 : 400, error: `HTTP ${got.status}` };
  }
  const thread = got.body?.thread;
  if (!isPostView(thread)) return { ok: false, status: 404, error: 'the post was deleted or can’t be found' };
  // The post asked for, under its author's DID: a handle in the link is now resolved.
  const [, did = '', collection = '', key = ''] = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(str(thread.post.uri)) || [];
  if (!DID.test(did) || collection !== service.collection || key !== rkey || (actor.startsWith('did:') && did !== actor) ||
    str(thread.post.author?.did) !== did) {
    return { ok: false, status: 502, error: `${service.name} answered with a different post` };
  }
  if (isLeftOut(thread.post)) return { ok: false, status: 403, error: 'the post is labelled to be hidden from people who aren’t signed in' };
  const text = threadText(service, thread, whole);
  return {
    ok: true,
    text,
    title: `${who(thread.post.author)} on ${service.name}: ${oneLine(thread.post.record?.text, 120)}`,
    url: `https://${service.web}/profile/${did}/post/${rkey}`,
    contentType: 'application/json',
    mediaType: 'application/json',
  };
};

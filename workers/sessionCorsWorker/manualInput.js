import { readAuthorizationEpoch } from './authorizationScopeFreshness.js';
import { resolveCanonicalWorkerSessionIdHex } from './sessionConfigMutation.js';
import { base64UrlEncode, signHmac, timingSafeEqual } from './tokenSigning.js';
import {
  MANUAL_INPUT_GRANT_HEADER, MANUAL_INPUT_GRANT_TTL_SECONDS, manualInputOn, readManualInputMark, readManualInputSource,
} from '../../shared/manualInput.mjs';

// Manual input: an admin entering answers given somewhere else, each account as its own participant. A record
// says so in its participant marker (`manualInput: { source }`). This Worker stores such a record only where
// the session has manual input on and the upload carries a grant: what one of the session's admins asked this
// Worker for, naming the same source. So a record that says it was entered by hand from a post was.
//
// A grant carries who asked and when it ends. The session, its ID, its access version and the source are
// signed in, not carried: another session, a rotated session, an access edit or another source ends it.
const GRANT_VERSION = 'mi1';
const GRANT_KEY_LABEL = 'manual-input-grant-v1';
const GRANT_PATTERN = /^mi1\.(0x[0-9a-f]{40})\.([1-9][0-9]{0,11})\.([A-Za-z0-9_-]{43})$/;

const OFF = Object.freeze({
  status: 403,
  body: { error: 'This session doesn’t have manual input switched on. An admin can turn it on in the session’s settings.', reason: 'manual_input_off' },
});
const ADMINS_ONLY = Object.freeze({
  status: 403, body: { error: 'Only the session’s admins enter answers by hand.', reason: 'manual_input_admin_required' },
});
const BAD_SOURCE = Object.freeze({
  status: 400, body: { error: 'Manual input names its source as one https link.', reason: 'manual_input_source_invalid' },
});
const NO_GRANT = Object.freeze({
  status: 403,
  body: { error: 'This record says an admin entered it by hand, and carries no grant from one for its source.', reason: 'manual_input_grant_invalid' },
});
const UNMARKED = Object.freeze({
  status: 400, body: { error: 'Manual input marks every record it stores with its source.', reason: 'manual_input_unmarked' },
});
const UNAVAILABLE = Object.freeze({
  status: 503, body: { error: 'Could not check the manual-input grant. Retry shortly.', reason: 'manual_input_unavailable' },
});

const lower = (value) => String(value == null ? '' : value).trim().toLowerCase();
const nowSeconds = (deps) => Math.floor((typeof deps?.now === 'function' ? deps.now() : Date.now()) / 1000);

// Its own key, so a grant never verifies as a sign-in or a ticket, nor either as a grant.
const signGrant = async ({ env, config, slug, admin, exp, source, deps }) => {
  const key = base64UrlEncode(await signHmac(GRANT_KEY_LABEL, env?.TOKEN_HMAC_SECRET, deps), deps);
  const fields = [GRANT_VERSION, lower(slug), resolveCanonicalWorkerSessionIdHex(config) || '', readAuthorizationEpoch(config), admin, exp, source];
  return base64UrlEncode(await signHmac(fields.join('\n'), key, deps), deps);
};

/** POST /manual-input/grant, from a signed-in admin: `{ source }` in, `{ grant, expiresAt }` out. */
export const grantManualInput = async ({ env, config, slug, address, isAdmin, body, deps } = {}) => {
  if (!manualInputOn(config)) return OFF;
  const admin = lower(address);
  if (isAdmin !== true || !/^0x[0-9a-f]{40}$/.test(admin)) return ADMINS_ONLY;
  const source = readManualInputSource(body?.source);
  if (!source) return BAD_SOURCE;
  if (readAuthorizationEpoch(config) === null) return UNAVAILABLE;
  const exp = nowSeconds(deps) + MANUAL_INPUT_GRANT_TTL_SECONDS;
  let mac;
  try {
    mac = await signGrant({ env, config, slug, admin, exp, source, deps });
  } catch {
    return UNAVAILABLE;
  }
  return { status: 200, body: { grant: [GRANT_VERSION, admin, exp, mac].join('.'), expiresAt: exp, source } };
};

// The marks a payload carries: on a single record, or on a bundle and on each answer in it. `covered` says every
// record in it is marked, by its own mark or the bundle's; `source` is theirs when they all name the same one.
const marksOf = (payload) => {
  const items = Array.isArray(payload?.responses) ? payload.responses : null;
  const top = readManualInputMark(payload?.participant);
  const each = (items || []).map((item) => readManualInputMark(item?.participant));
  const marked = [top, ...each].filter((mark) => mark.marked);
  const sources = new Set(marked.map((mark) => mark.source));
  return {
    any: marked.length > 0,
    covered: top.marked || (each.length > 0 && each.every((mark) => mark.marked)),
    source: sources.size === 1 ? [...sources][0] : '',
  };
};

/**
 * What an upload must pass before it is stored: `{ ok: true }`, or the refusal as `{ ok: false, status, body }`.
 * `payload` is the record when this Worker can read it. An upload with neither the mark nor a grant passes
 * untouched; one with either needs the setting on, the mark on every record it holds, and a grant that is in
 * date, was made for the marks' one source and was asked for by someone `isAdmin` still counts as an admin.
 */
export const checkManualInputUpload = async ({ env, request, config, slug, payload, isAdmin, deps } = {}) => {
  const marks = marksOf(payload);
  const grant = String(request?.headers?.get?.(MANUAL_INPUT_GRANT_HEADER) || '').trim();
  if (!marks.any && !grant) return { ok: true };
  if (!manualInputOn(config)) return { ok: false, ...OFF };
  if (!marks.covered) return { ok: false, ...UNMARKED };
  if (!marks.source) return { ok: false, ...BAD_SOURCE };
  const match = grant.match(GRANT_PATTERN);
  if (!match || readAuthorizationEpoch(config) === null) return { ok: false, ...NO_GRANT };
  const [, admin, expText, mac] = match;
  const exp = Number(expText);
  if (nowSeconds(deps) >= exp) return { ok: false, ...NO_GRANT };
  let expected;
  try {
    expected = await signGrant({ env, config, slug, admin, exp, source: marks.source, deps });
  } catch {
    return { ok: false, ...UNAVAILABLE };
  }
  if (!timingSafeEqual(expected, mac) || isAdmin?.(admin) !== true) return { ok: false, ...NO_GRANT };
  return { ok: true, source: marks.source, admin };
};

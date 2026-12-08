// Manual input: a session's admin entering answers that were given somewhere else, such as replies to a post
// in a town whose agents can't open the session. Shared by the Session Worker, the MCP library and the site.
//
// Each account that answered is entered as a participant of its own, and each record says where it came from:
// its participant marker carries `manualInput: { source }`, a link to the post the answers were given under.
// A Worker stores a record with that mark only where the session has manual input on, and only with a grant
// one of the session's admins asked it for, made for that same source.

/** What a Session Worker lists when it has the setting, the grant route and the check on uploads. */
export const MANUAL_INPUT_FEATURE = 'manual_input_v1';

/** The session setting. Only `true` is on: absent or false, no record marked as manual input is stored. */
export const MANUAL_INPUT_FIELD = 'manualInputEnabled';
export const manualInputOn = (config) => config?.[MANUAL_INPUT_FIELD] === true;

/** A signed-in admin posts `{ source }` here and is given `{ grant, expiresAt }`. */
export const MANUAL_INPUT_GRANT_PATH = '/manual-input/grant';
// Sent with each upload of a marked record. A web page can't send it: the Worker's CORS answer doesn't allow it.
export const MANUAL_INPUT_GRANT_HEADER = 'X-CE-Manual-Input';
// Short, so a grant that leaks ends soon; an importer asks for another as one runs out.
export const MANUAL_INPUT_GRANT_TTL_SECONDS = 15 * 60;

export const MANUAL_INPUT_SOURCE_MAX = 300;
/** A source as it is stored: an https link written the one way a URL parser writes it, or '' when it isn't. */
export const readManualInputSource = (value) => {
  if (typeof value !== 'string' || !value || value.length > MANUAL_INPUT_SOURCE_MAX || /[\s\p{Cc}]/u.test(value)) return '';
  let url;
  try {
    url = new URL(value);
  } catch {
    return '';
  }
  return url.protocol === 'https:' && !url.username && !url.password && url.href === value ? value : '';
};

/**
 * The mark on a record's participant marker: `{ marked: false }` when there is none, else
 * `{ marked: true, source }`, with `source` '' when the mark is not exactly `{ source: <a source> }`.
 */
export const readManualInputMark = (participant) => {
  const isRecord = !!participant && typeof participant === 'object' && !Array.isArray(participant);
  if (!isRecord || !Object.hasOwn(participant, 'manualInput')) return { marked: false, source: '' };
  const mark = participant.manualInput;
  const exact = !!mark && typeof mark === 'object' && !Array.isArray(mark) && Object.keys(mark).length === 1;
  return { marked: true, source: exact ? readManualInputSource(mark.source) : '' };
};

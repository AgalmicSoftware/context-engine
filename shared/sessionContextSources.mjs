// Context sources: files and links added to a session for its AI. They are
// doc-library records (resource docsContext) whose CE-DocRole tag says which:
// 'context' for a file or link someone added, 'context-text' for the text the
// session's AI read from one of those PDFs or images. Each is for everyone with access
// to the session, for the members of some of its groups, or for admins only.
export const CONTEXT_ROLE = 'context';
export const CONTEXT_TEXT_ROLE = 'context-text';

export const CONTEXT_TAGS = Object.freeze({
  role: 'CE-DocRole',
  kind: 'CE-DocKind',
  name: 'CE-DocName',
  mime: 'CE-DocMime',
  url: 'CE-ContextUrl',
  fetchedAt: 'CE-ContextFetchedAt',
  derivedFrom: 'CE-DocDerivedFromTx',
  readBy: 'CE-ReadBy',
  readModel: 'CE-ReadModel',
  readAt: 'CE-ReadAt',
  // Self-declared by an agent on what it adds: a label in the list, never a reason for access.
  adderKind: 'CE-AdderKind',
  adderName: 'CE-AdderName',
});

export const CONTEXT_SOURCE_LIMITS = Object.freeze({
  pdfBytes: 20 * 1024 * 1024,
  // An image as stored. Sent as base64 it is a third larger, inside what each provider takes for one image.
  imageBytes: 5 * 1024 * 1024,
  textFileBytes: 1024 * 1024,
  // A linked page as fetched, before its text is taken out.
  pageBytes: 2 * 1024 * 1024,
  snapshotChars: 100_000,
  // Text the session's AI returns for a PDF or an image.
  readTextChars: 100_000,
  titleChars: 120,
  // A link is also a storage tag, and tag values stop at 1,024 characters.
  urlChars: 1000,
  // The groups one item may be locked to; reading it checks each in turn.
  lockedGroups: 20,
  // An agent's display name, as long as its profile allows.
  adderNameChars: 80,
  // Context items one person or agent may add to a session; admins are not limited.
  perAdder: 20,
});

// File types a context source may have; others (Office files, video, SVG and animated images) are refused.
export const CONTEXT_FILE_TYPES = Object.freeze({
  pdf: 'application/pdf',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
});
const CONTEXT_FILE_MIMES = new Set(Object.values(CONTEXT_FILE_TYPES));
// Word and PowerPoint files, turned into Markdown where they are added (shared/contextOfficeText.mjs)
// and stored as Markdown files: a Worker never takes one as it is.
export const CONTEXT_OFFICE_TYPES = Object.freeze({
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
});
export const CONTEXT_OFFICE_LIMITS = Object.freeze({
  // The file as added, as large as a PDF may be.
  fileBytes: 20 * 1024 * 1024,
  // One XML part unpacked, and all the parts read from one file.
  partBytes: 32 * 1024 * 1024,
  unpackedBytes: 64 * 1024 * 1024,
  entries: 10_000,
  slides: 1000,
});

/** 'docx' or 'pptx' for a Word or PowerPoint file, from its type or name; else ''. */
export const contextOfficeKind = ({ name = '', type = '' } = {}) => {
  const declared = text(type).split(';')[0].toLowerCase();
  const extension = /\.([a-z0-9]+)$/i.exec(text(name))?.[1]?.toLowerCase() || '';
  return Object.keys(CONTEXT_OFFICE_TYPES).find((kind) => CONTEXT_OFFICE_TYPES[kind] === declared || kind === extension) || '';
};
const CONTEXT_IMAGE_MIMES = new Set([CONTEXT_FILE_TYPES.png, CONTEXT_FILE_TYPES.jpeg, CONTEXT_FILE_TYPES.webp]);

/** True for an image a context source may be. */
export const isContextImage = (contentType) => CONTEXT_IMAGE_MIMES.has(contentType);

/**
 * True for a file whose text is the session's AI's reading of it: a PDF or an
 * image. Any other file is its own text.
 */
export const contextFileIsReadByAi = (contentType) => contentType === CONTEXT_FILE_TYPES.pdf || isContextImage(contentType);

/** What a file of this type is called in a message: 'PDF', 'image' or 'text file'. */
export const contextFileNoun = (contentType) =>
  contentType === CONTEXT_FILE_TYPES.pdf ? 'PDF' : isContextImage(contentType) ? 'image' : 'text file';

export const ADMINS_ONLY_ACCESS = Object.freeze({
  match: 'all',
  conditions: Object.freeze([Object.freeze({ kind: 'worker_role', role: 'admin' })]),
});

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/** Everyone the session admits may add files and links, unless an admin limits it to admins. */
export const participantsMayAddContext = (config) => config?.contextAdditionPolicy !== 'admin_only';

/**
 * Context cards are off unless an admin turns them on. On, the session's AI
 * writes a card for each source added, people may write and edit cards, the AI
 * is told of sources it had no room to read, and whoever adds a PDF or image
 * may have the AI read it once.
 */
export const contextCardsOn = (config) => config?.contextCardsEnabled === true;

/** The one adder mark an item may carry: an agent's. */
export const CONTEXT_AGENT_ADDER = 'agent';

// Control characters, and the marks that reorder text, which could make a name read as another.
const NAME_CONTROLS = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** An agent's name as an item carries it: one line of plain text, cut to fit. */
export const agentAdderName = (name = '') =>
  text(text(name).replace(NAME_CONTROLS, ' ').replace(/\s+/g, ' ').slice(0, CONTEXT_SOURCE_LIMITS.adderNameChars));

/** The tags that mark an item an agent added, with the name it goes by when it has one. */
export const agentAdderTags = (name = '') => {
  const clean = agentAdderName(name);
  return [
    { name: CONTEXT_TAGS.adderKind, value: CONTEXT_AGENT_ADDER },
    ...(clean ? [{ name: CONTEXT_TAGS.adderName, value: clean }] : []),
  ];
};

/**
 * Why an item's adder tags are refused, or '' when it has none or the agent's
 * mark once, with at most one plain name.
 */
export const contextAdderProblem = (tags) => {
  const list = Array.isArray(tags) ? tags.filter(isRecord) : [];
  const values = (name) => list.filter((tag) => text(tag.name) === name).map((tag) => text(tag.value));
  const [kinds, names] = [values(CONTEXT_TAGS.adderKind), values(CONTEXT_TAGS.adderName)];
  if (kinds.length > 1 || names.length > 1) return 'An item names who added it once at most.';
  if (kinds.length && kinds[0] !== CONTEXT_AGENT_ADDER) return 'The only mark for who added an item is "agent".';
  if (names.length && !kinds.length) return 'Only an item an agent added carries its name.';
  if (names.length && (names[0].length > CONTEXT_SOURCE_LIMITS.adderNameChars || names[0].search(NAME_CONTROLS) >= 0)) {
    return `An agent's name is plain text of at most ${CONTEXT_SOURCE_LIMITS.adderNameChars} characters.`;
  }
  return '';
};

const groupIdList = (groupIds) =>
  [...new Set((Array.isArray(groupIds) ? groupIds : []).map((id) => text(id).toLowerCase()).filter(Boolean))].sort();

/**
 * The rule for an item locked to some of the session's groups: the members of any
 * of them may read it, and admins, who may have to remove it.
 */
export const groupLockedAccess = (groupIds) => ({
  match: 'any',
  conditions: [
    { kind: 'worker_role', role: 'admin' },
    { kind: 'worker_group', groupIds: groupIdList(groupIds) },
  ],
});

/** The groups an item is locked to when its rule is exactly groupLockedAccess's, and null for any other rule. */
export const groupLockedIds = (accessConditions) => {
  if (!isRecord(accessConditions) || text(accessConditions.match).toLowerCase() !== 'any') return null;
  const conditions = Array.isArray(accessConditions.conditions) ? accessConditions.conditions : [];
  const [admin, group] = conditions;
  const groupIds = groupIdList(group?.groupIds);
  return conditions.length === 2 &&
    isAdminsOnlyAccess({ match: 'all', conditions: [admin] }) &&
    isRecord(group) && text(group.kind).toLowerCase() === 'worker_group' &&
    Object.keys(group).every((key) => key === 'kind' || key === 'groupIds') && groupIds.length
    ? groupIds
    : null;
};

/** A tag's value from a storage tag list ({ name, value }[]), or ''. */
export const contextTagValue = (tags, name) =>
  text((Array.isArray(tags) ? tags : []).find((tag) => isRecord(tag) && text(tag.name) === name)?.value);

/** 'context', 'context-text' or '' for anything else in the doc library. */
export const contextRoleOf = (tags) => {
  const role = contextTagValue(tags, CONTEXT_TAGS.role).toLowerCase();
  return role === CONTEXT_ROLE || role === CONTEXT_TEXT_ROLE ? role : '';
};

/** True for exactly the admins-only condition, so the two privacy levels stay unambiguous. */
export const isAdminsOnlyAccess = (accessConditions) => {
  if (!isRecord(accessConditions) || text(accessConditions.match).toLowerCase() !== 'all') return false;
  const conditions = Array.isArray(accessConditions.conditions) ? accessConditions.conditions : [];
  return (
    conditions.length === 1 &&
    isRecord(conditions[0]) &&
    text(conditions[0].kind).toLowerCase() === 'worker_role' &&
    text(conditions[0].role || 'admin').toLowerCase() === 'admin' &&
    Object.keys(conditions[0]).every((key) => key === 'kind' || key === 'role')
  );
};

/** The groups an item is locked to, or none for any other rule, so the privacy levels stay unambiguous. */
export const lockedGroupsOf = (accessConditions) => {
  if (!isRecord(accessConditions) || text(accessConditions.match).toLowerCase() !== 'any') return [];
  const conditions = Array.isArray(accessConditions.conditions) ? accessConditions.conditions : [];
  const kindOf = (condition) => (isRecord(condition) ? text(condition.kind).toLowerCase() : '');
  const role = conditions.find((condition) => kindOf(condition) === 'worker_role');
  const group = conditions.find((condition) => kindOf(condition) === 'worker_group');
  const groupIds = Array.isArray(group?.groupIds) ? groupIdList(group.groupIds) : [];
  return conditions.length === 2 && role && text(role.role).toLowerCase() === 'admin' &&
    groupIds.length > 0 && groupIds.length <= CONTEXT_SOURCE_LIMITS.lockedGroups
    ? groupIds
    : [];
};

/** A file's content type from its type or name, when context sources accept it; else ''. */
export const resolveContextFileType = ({ name = '', type = '' } = {}) => {
  const declared = text(type).split(';')[0].toLowerCase();
  if (CONTEXT_FILE_MIMES.has(declared)) return declared;
  const extension = /\.([a-z0-9]+)$/i.exec(text(name))?.[1]?.toLowerCase() || '';
  return Object.hasOwn(CONTEXT_FILE_TYPES, extension) ? CONTEXT_FILE_TYPES[extension] : '';
};

/** The most bytes a context file of this type may have. */
export const contextFileByteLimit = (contentType) =>
  contentType === CONTEXT_FILE_TYPES.pdf
    ? CONTEXT_SOURCE_LIMITS.pdfBytes
    : isContextImage(contentType) ? CONTEXT_SOURCE_LIMITS.imageBytes : CONTEXT_SOURCE_LIMITS.textFileBytes;

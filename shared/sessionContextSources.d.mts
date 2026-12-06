export const CONTEXT_ROLE: 'context';
export const CONTEXT_TEXT_ROLE: 'context-text';

export const CONTEXT_TAGS: Readonly<{
  role: 'CE-DocRole';
  kind: 'CE-DocKind';
  name: 'CE-DocName';
  mime: 'CE-DocMime';
  url: 'CE-ContextUrl';
  fetchedAt: 'CE-ContextFetchedAt';
  derivedFrom: 'CE-DocDerivedFromTx';
  readBy: 'CE-ReadBy';
  readModel: 'CE-ReadModel';
  readAt: 'CE-ReadAt';
  adderKind: 'CE-AdderKind';
  adderName: 'CE-AdderName';
}>;

export const CONTEXT_SOURCE_LIMITS: Readonly<{
  pdfBytes: number;
  imageBytes: number;
  textFileBytes: number;
  pageBytes: number;
  snapshotChars: number;
  readTextChars: number;
  titleChars: number;
  urlChars: number;
  lockedGroups: number;
  adderNameChars: number;
  perAdder: number;
}>;

export const CONTEXT_FILE_TYPES: Readonly<{
  pdf: 'application/pdf';
  md: 'text/markdown';
  markdown: 'text/markdown';
  txt: 'text/plain';
  csv: 'text/csv';
  json: 'application/json';
  png: 'image/png';
  jpg: 'image/jpeg';
  jpeg: 'image/jpeg';
  webp: 'image/webp';
}>;
export const CONTEXT_OFFICE_TYPES: Readonly<{
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
}>;
export const CONTEXT_OFFICE_LIMITS: Readonly<{
  fileBytes: number;
  partBytes: number;
  unpackedBytes: number;
  entries: number;
  slides: number;
}>;
/** 'docx' or 'pptx' for a Word or PowerPoint file, from its type or name; else ''. */
export function contextOfficeKind(file?: { name?: string; type?: string }): '' | 'docx' | 'pptx';
/** True for an image a context source may be. */
export function isContextImage(contentType: unknown): boolean;
/** True for a file whose text is the session's AI's reading of it: a PDF or an image. */
export function contextFileIsReadByAi(contentType: unknown): boolean;
/** What a file of this type is called in a message. */
export function contextFileNoun(contentType: unknown): 'PDF' | 'image' | 'text file';

/** The worker_role condition that makes an item admins only. */
export const ADMINS_ONLY_ACCESS: Readonly<{
  match: 'all';
  conditions: ReadonlyArray<Readonly<{ kind: 'worker_role'; role: 'admin' }>>;
}>;

export function contextTagValue(tags: unknown, name: string): string;
export function contextRoleOf(tags: unknown): '' | 'context' | 'context-text';
export function isAdminsOnlyAccess(accessConditions: unknown): boolean;
export function participantsMayAddContext(config: unknown): boolean;
export function contextCardsOn(config: unknown): boolean;
/** The one adder mark an item may carry: an agent's. */
export const CONTEXT_AGENT_ADDER: 'agent';
/** An agent's name as an item carries it: one line of plain text, cut to fit. */
export function agentAdderName(name?: string): string;
/** The tags that mark an item an agent added, with the name it goes by when it has one. */
export function agentAdderTags(name?: string): Array<{ name: string; value: string }>;
/** Why an item's adder tags are refused, or '' when they are fine. */
export function contextAdderProblem(tags: unknown): string;
export function groupLockedAccess(groupIds: string[]): {
  match: 'any';
  conditions: Array<{ kind: string; role?: string; groupIds?: string[] }>;
};
/** The groups an item is locked to, or none for any other rule. */
export function lockedGroupsOf(accessConditions: unknown): string[];
/** The content type context sources accept for this file, or ''. */
export function resolveContextFileType(file?: { name?: string; type?: string }): string;
export function contextFileByteLimit(contentType: string): number;

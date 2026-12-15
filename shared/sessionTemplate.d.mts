import type { InterviewSettings } from './interviewSettings.mjs';
import type { ResultsAnalysisSettings } from './resultsAnalysisSettings.mjs';

export const SESSION_TEMPLATE_FORMAT: 'ce.session-template/v1';
/** Largest template JSON accepted from a paste, an upload or a link, in UTF-8 bytes. */
export const SESSION_TEMPLATE_MAX_BYTES: number;

export type SessionTemplateModel = { provider: string; model: string };

/** A question's portable fields; its ID is derived when it is added to a session. */
export type SessionTemplateQuestion = {
  prompt: string;
  type: 'binary' | 'freeform' | 'rating' | 'multichoice' | 'quadratic';
  tags?: string[];
  /** multichoice and quadratic: at least two, none repeated. */
  options?: string[];
  /** multichoice only. */
  singleSelect?: boolean;
  /** rating only. */
  scale?: { min: number; max: number; minLabel: string; maxLabel: string };
  /** quadratic only. */
  voiceCredits?: number;
};

/** A session setup's portable fields, named as in the setup draft. */
export type SessionTemplate = {
  format: 'ce.session-template/v1';
  /** Links a shared draft to the local draft it came from; '' when unset. */
  draftId: string;
  sessionName: string;
  sessionInfo: string;
  sessionHeader: string;
  sessionEndsAt: string;
  appearance: { colorSchemeId: string };
  sessionContext: { title: string; paragraphs: string[]; links: Array<{ label: string; url: string }> };
  /** Files are listed by name and privacy only, to attach again. */
  contextFiles: Array<{ name: string; adminsOnly?: boolean }>;
  /** Whether the new session starts with Context cards on; off by default. */
  contextCardsEnabled: boolean;
  questionsGenPrompt: string;
  /** Added to the session after it is created; at most 200. */
  questions: SessionTemplateQuestion[];
  defaultTags: string;
  defaultGroupTags: string;
  groupCreationPolicy: 'participants' | 'admin_only';
  interviewModeEnabled: boolean;
  interviewMode: InterviewSettings & { realtimeModel: string };
  resultsAnalysis: ResultsAnalysisSettings;
  ai: {
    reasoningEffort: string;
    /** Whether OpenRouter may use only zero-data-retention providers. */
    openrouterZdr: 'only' | 'off';
    models: {
      fast: SessionTemplateModel;
      thinking: SessionTemplateModel;
      transcription: SessionTemplateModel;
      /** The Session Agent's own model; left out, it follows the fast model. */
      'session-agent'?: SessionTemplateModel;
    };
  };
  /** Shape-checked only; validateSessionModeProfile judges it. null keeps the page's default profile. */
  sessionModeProfile: Record<string, unknown> | null;
  /** Whether the new session has the personal analysis card; on by default. */
  analysisCardEnabled: boolean;
};

/**
 * The fields an input itself gave, with their validated values. Applying it changes only these: other objects
 * merge field by field, while sessionContext, each ai.models entry and sessionModeProfile apply whole.
 */
export type SessionTemplateGiven = { [K in keyof SessionTemplate]?: GivenValue<SessionTemplate[K]> };
type GivenValue<T> = T extends unknown[]
  ? T
  : T extends Record<string, unknown>
    ? { [K in keyof T]?: GivenValue<T[K]> }
    : T;

export type SessionTemplateError = { path: string; message: string };
export type SessionTemplateResult =
  | { ok: true; template: SessionTemplate; given: SessionTemplateGiven }
  | { ok: false; errors: SessionTemplateError[] };
export type SessionTemplateChange = { path: string; before: unknown; after: unknown };

/** Rejects unknown fields and secret-shaped text by path; `template` fills missing fields with defaults. */
export function validateSessionTemplate(value: unknown): SessionTemplateResult;
/** For Import (paste or upload): size cap, JSON, prototype-key check, then validation. */
export function parseSessionTemplateJson(text: unknown): SessionTemplateResult;
/** For Export: picks the portable fields from a setup draft, then validates them. */
export function sessionTemplateFromDraft(draft: unknown): SessionTemplateResult;
/** Changed fields, in field order; lists compare whole. Fields `after` leaves out are unchanged. */
export function diffSessionTemplates(
  before: SessionTemplate,
  after: SessionTemplate | SessionTemplateGiven,
): SessionTemplateChange[];

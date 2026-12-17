import { WORKER_GROUP_READ_PROOF_V2_FEATURE } from '@ce-shared/workerGroupJoin.mjs';
import { ANALYSIS_CARD_FEATURE } from '@ce-shared/analysisCardSaved.mjs';
import {
  GPT_LIVE_1_1_FEATURE,
  INTERVIEW_QUESTION_ORDER_FEATURE,
  INTERVIEW_RESEARCH_FEATURE,
  INTERVIEW_VOICE_CONTEXT_FEATURE,
} from '@ce-shared/realtimeInterviewConfig.mjs';
import { MANUAL_INPUT_FEATURE } from '@ce-shared/manualInput.mjs';

import { tr } from '../../utilities/i18n/translate';
import { readWorkerCapabilities } from '../../utilities/worker/workerCapabilities';

// Workers report their release from 0.9.3 on; an earlier one answers without it.
export const WORKER_RELEASE_UNREPORTED = tr('Not reported');

/** The release a Session Worker runs, as Settings shows it; empty when the Worker can't be read. */
export const readWorkerReleaseLabel = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<string> => {
  if (!workerOrigin) return '';
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.unavailable ? '' : found.release || WORKER_RELEASE_UNREPORTED;
};

// The first proof version bound to an individual Worker postdates the
// whole-session group gate. Don't offer a privacy promise to older Workers.
export const readWorkerTakesGroupAccess = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const { features } = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return features.includes('worker_groups') && features.includes(WORKER_GROUP_READ_PROOF_V2_FEATURE);
};

/** Whether the Session Worker keeps AI draft text for admins (0.9.6 on); null when it can't be read. */
export const readWorkerKeepsDraftText = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean | null> => {
  if (!workerOrigin) return null;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.unavailable ? null : found.features.includes('draft_text_v1');
};

/** Whether the Session Worker takes feedback about the app (0.9.8 on); false when it can't be read. */
export const readWorkerTakesFeedback = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes('session_feedback');
};

/**
 * Whether the Session Worker signs people in from an agent's link and has the switch for AI agents; false when it
 * can't be read. An older one would refuse the setting.
 */
export const readWorkerHasAgentSignIn = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes('agent_sign_in_link_v1');
};

/**
 * Whether the Session Worker can show names to people signed out; false when it can't be read. An older one would
 * refuse the setting.
 */
export const readWorkerShowsPublicNames = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes('session_names_public_v1');
};

/**
 * Whether the Session Worker takes answers its admins enter from somewhere else; false when it can't be read. An
 * older one would refuse the setting.
 */
export const readWorkerTakesManualInput = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes(MANUAL_INPUT_FEATURE);
};

/**
 * Whether the Session Worker keeps a session's choice to leave out "Continue with Google"; false when it can't be
 * read. An older one would refuse the setting.
 */
export const readWorkerHasGoogleSignInSwitch = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes('google_sign_in_switch_v1');
};

/** Whether the Session Worker keeps context cards; false when it can't be read. An older one would refuse the setting. */
export const readWorkerKeepsContextCards = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes('context_cards_v1');
};

/**
 * Whether the Session Worker reads a session's context links for its AI by itself, after a save and when the
 * Session Agent is asked; false when it can't be read. An older one reads a page only when someone adds it.
 */
export const readWorkerReadsSessionLinks = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes('session_link_reading_v1');
};

/** Whether the Session Worker accepts a note on where research data goes (0.9.11 on); false when it can't be read. */
export const readWorkerTakesDataNote = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes('interview_data_note_v1');
};

/** Whether the Session Worker takes the voice interview's context setting (0.9.26 on); null when it can't be read. */
export const readWorkerTakesVoiceContext = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean | null> => {
  if (!workerOrigin) return null;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.unavailable ? null : found.features.includes(INTERVIEW_VOICE_CONTEXT_FEATURE);
};

/** Whether the Session Worker takes the interview's question order setting; null when it can't be read. */
export const readWorkerTakesQuestionOrder = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean | null> => {
  if (!workerOrigin) return null;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.unavailable ? null : found.features.includes(INTERVIEW_QUESTION_ORDER_FEATURE);
};

export const readWorkerTakesResearchSwitch = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean | null> => {
  if (!workerOrigin) return null;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.unavailable ? null : found.features.includes(INTERVIEW_RESEARCH_FEATURE);
};

/** Whether the Session Worker takes gpt-live-1.1 as the interview voice model; null when it can't be read. */
export const readWorkerTakesGptLive11 = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean | null> => {
  if (!workerOrigin) return null;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.unavailable ? null : found.features.includes(GPT_LIVE_1_1_FEATURE);
};

/** Which Session Agent options the Session Worker accepts (0.9.11 on); none when it can't be read. */
export const readWorkerSessionAgentOptions = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<{ recordChats: boolean; anyoneCanAsk: boolean; answeredOnly: boolean }> => {
  if (!workerOrigin) return { recordChats: false, anyoneCanAsk: false, answeredOnly: false };
  const { features } = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return {
    recordChats: features.includes('session_agent_chats'),
    anyoneCanAsk: features.includes('session_agent_signed_out'),
    answeredOnly: features.includes('session_agent_answered_only'),
  };
};

/** Whether the Session Worker has the analysis card's picture and saved card; false when it can't be read. */
export const readWorkerHasAnalysisCard = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes(ANALYSIS_CARD_FEATURE);
};

export const WORKERS_AI_FEATURE = 'workers_ai_v1';

/** Whether the Session Worker can answer the Session Agent on Cloudflare's models: it has the AI binding. */
export const readWorkerRunsWorkersAi = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes(WORKERS_AI_FEATURE);
};

export const OPENROUTER_ZDR_FEATURE = 'openrouter_zdr_v1';

/**
 * Whether the Session Worker keeps OpenRouter to zero-data-retention providers; false when it can't be read. An
 * older one sends OpenRouter no such filter, so a session on it isn't moved onto OpenRouter.
 */
export const readWorkerKeepsOpenRouterZdr = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes(OPENROUTER_ZDR_FEATURE);
};

export const AI_DAILY_LIMIT_FEATURE = 'ai_daily_limit_v1';

/** Whether the Session Worker counts a separate AI daily limit (0.9.9 on); false when it can't be read. */
export const readWorkerCountsAiLimit = async (
  workerOrigin: string,
  sessionSlug: string,
  fetchImpl?: typeof fetch,
): Promise<boolean> => {
  if (!workerOrigin) return false;
  const found = await readWorkerCapabilities(workerOrigin, sessionSlug, fetchImpl ? { fetchImpl } : {});
  return found.features.includes(AI_DAILY_LIMIT_FEATURE);
};

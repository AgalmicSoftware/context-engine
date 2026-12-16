import { resolveCanonicalWorkerSessionIdHex } from './sessionConfigMutation.js';
import { buildAgentHttpCapability } from './agent/capability.mjs';
import { callSessionConfigCoordinator } from './sessionConfigAuthority.js';
import { SESSION_CONFIG_MIGRATION_REQUIRED_REASON } from './sessionConfigSecretsStore.js';
import { getDefaultWorkerSessionSlug, validateInboundWorkerSessionSlug } from './sessionSlugResolution.js';
import { getStorageIndexBinding, resolvePayloadAccessControl } from './storageRouteExecution.js';
import { workerGroupCodeReadsOn } from './workerGroupInvites.js';
import {
  GPT_LIVE_1_1_FEATURE,
  INTERVIEW_QUESTION_ORDER_FEATURE,
  INTERVIEW_RESEARCH_FEATURE,
  INTERVIEW_VOICE_CONTEXT_FEATURE,
} from '../../shared/realtimeInterviewConfig.mjs';
import { ANALYSIS_CARD_DRAWING_FEATURE } from '../../shared/analysisCardSaved.mjs';
import { AGENT_SIGN_IN_FEATURE } from '../../shared/agentSignIn.mjs';
import { MANUAL_INPUT_FEATURE } from '../../shared/manualInput.mjs';
import { WORKER_GROUP_READ_CODE_FEATURE, WORKER_GROUP_READ_PROOF_V2_FEATURE } from '../../shared/workerGroupJoin.mjs';

import { QUESTION_IDS_FEATURE } from '../../shared/questions/questionId.mjs';
import { ANSWER_STORE_FEATURE } from './answerStoreBinding.js';
import { SESSION_ANSWERS_FEATURE } from './sessionAnswersRoute.js';
export const FEATURES = Object.freeze([
  'agent_http_v1',
  // /auth/agent-link/* and the agentParticipationEnabled setting; an older Worker refuses the key on save.
  AGENT_SIGN_IN_FEATURE,
  // limits.aiPerWalletPerDay is honoured; older Workers store it and ignore it.
  'ai_daily_limit_v1',
  // A saved card's drawn pages are kept and served under the card's own rule, and /analysis-card/picture takes
  // cachedOnly: an older Worker would draw a picture, and spend an AI call, for that request.
  ANALYSIS_CARD_DRAWING_FEATURE,
  // The personal analysis card's picture and saved card; they answer only where analysisCardEnabled is true.
  'analysis_card_v1',
  // A session may keep its answers in its coordinator (answerStore); an older Worker refuses the key on save.
  ANSWER_STORE_FEATURE,
  // A context link may be an at:// link to a Bluesky or Delvetown post, and such posts' web links are read
  // through their networks' APIs; an older Worker refuses at:// links.
  'context_atproto_posts_v1',
  // Context sources carry cards: /storage/context takes set-card and make-card, and lists show each card.
  'context_cards_v1',
  // A context link may be locked to some of the session's groups, as a file may.
  'context_link_groups_v1',
  'context_sources_v1',
  'draft_text_v1',
  'envelope_export_identity_v1',
  // googleSignInEnabled, by which a session's page leaves out "Continue with Google"; an older Worker refuses
  // the key on save.
  'google_sign_in_switch_v1',
  // A group may have an agent of its own: the session's groupAgents setting, a group record's `agent`,
  // /group-agent/status and /group-agent/ask, and each group's stored chats, carried by a backup. An older Worker
  // refuses the session's setting on save and drops a group's `agent` unsaved, so sites check before offering either.
  'group_agents_v1',
  // A one-use group code can read without being spent, with a proof made for this Worker. Listed only by a
  // Worker deployed with CE_GROUP_CODE_READS on (see workerGroupCodeReadsOn).
  WORKER_GROUP_READ_CODE_FEATURE,
  // A read invite may name this Worker, and is then refused by every other one.
  WORKER_GROUP_READ_PROOF_V2_FEATURE,
  // interviewMode.dataNote, the session's note on where research data goes; older Workers reject the key.
  'interview_data_note_v1',
  // interviewMode.realtimeModel may be gpt-live-1.1; older Workers refuse it on save.
  GPT_LIVE_1_1_FEATURE,
  // interviewMode.questionOrder sets the order interviews take questions in; older Workers reject the key.
  INTERVIEW_QUESTION_ORDER_FEATURE,
  INTERVIEW_RESEARCH_FEATURE,
  // interviewMode.voiceSessionContext gives the voice interviewer the session's context; older Workers reject the key.
  INTERVIEW_VOICE_CONTEXT_FEATURE,
  // manualInputEnabled, POST /manual-input/grant and the check on uploads marked as an admin's manual input; an
  // older Worker refuses the key on save and stores such a record unchecked.
  MANUAL_INPUT_FEATURE,
  // ai.openrouterZdr: whether OpenRouter may route only to providers with zero data retention. An older Worker
  // ignores the key, so a site checks before it saves 'only'.
  'openrouter_zdr_v1',
  'participant_context_links_v1',
  'participant_context_v1',
  // A session made here may give its questions random IDs (the questionIds setting) and then refuses a second
  // readable question with the same content; an older Worker refuses the key on save.
  QUESTION_IDS_FEATURE,
  'recovery_key_export',
  'response_upload_receipts',
  'results_analysis_retry_v1',
  // sessionAgent.askersMustHaveAnswered lets only people who have answered ask; an older Worker refuses the setting.
  'session_agent_answered_only',
  // Chats with the Session Agent can be stored, read by admins and cleared.
  'session_agent_chats',
  // People who aren't signed in may ask the Session Agent, where its setting allows.
  'session_agent_signed_out',
  // /storage/answers and the answersPull setting: answers read as data, a page at a time, unless the session turns it off; an older Worker refuses the setting.
  SESSION_ANSWERS_FEATURE,
  'session_backup_v1',
  'session_directory_v1',
  'session_feedback',
  // The Worker reads the links saved in sessionContext as context sources, in the background;
  // sessionLinkReading sets how. An older Worker refuses the key on save and reads no links itself.
  'session_link_reading_v1',
  // namesPublic shows names to people signed out whom the session's read rule admits; an older Worker refuses the key.
  'session_names_public_v1',
  // GET /names, GET /names/me, POST /names/set and POST /admin/names/clear; namesEnabled turns them off.
  'session_names_v1',
  'storage_read_batch_v1',
  'upload_authority_stamps',
  'worker_groups',
  // POST /admin/update-worker: an admin with a Cloudflare token replaces this Worker's code with a newer release.
  'worker_self_update_v1',
]);
// The Session Agent can answer on Cloudflare's models: only a Worker with the AI binding.
export const WORKERS_AI_FEATURE = 'workers_ai_v1';

/* global __CE_RELEASE_VERSION__ */
// scripts/worker-bundle.mjs sets this from package.json; unbundled source reports null.
export const workerRelease = () => (
  typeof __CE_RELEASE_VERSION__ === 'string' && __CE_RELEASE_VERSION__ ? __CE_RELEASE_VERSION__ : null
);

export const dispatchWorkerCapabilities = async ({ request, env = {}, headers = {} }) => {
  const deployed = FEATURES.filter((feature) => feature !== WORKER_GROUP_READ_CODE_FEATURE || workerGroupCodeReadsOn(env));
  const body = {
    type: 'ce_worker_capabilities', version: 1, apiVersion: 1,
    bundle: env.CE_BUNDLE_SHA256 || null, release: workerRelease(), features: deployed.filter((feature) => feature !== 'recovery_key_export'),
  };
  const ai = typeof env.AI?.run === 'function' ? [WORKERS_AI_FEATURE] : [];
  body.features = [...body.features, ...ai];
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Cache-Control', 'public, max-age=30');
  const url = new URL(request.url);
  if (url.searchParams.has('slug')) {
    const validated = validateInboundWorkerSessionSlug(url.searchParams.get('slug'));
    if (!validated.ok) return Response.json({ error: validated.error }, { status: 400, headers: responseHeaders });
    const pinnedSlug = getDefaultWorkerSessionSlug(env);
    if (pinnedSlug && pinnedSlug === validated.slug) body.features = [...deployed, ...ai];
    const bound = !!env.CE_SESSION_COORDINATOR?.idFromName && !!env.CE_SESSION_COORDINATOR?.get;
    const current = bound
      ? await callSessionConfigCoordinator({ env, slug: validated.slug, path: 'current' })
      : null;
    const migration = current?.body?.reason === SESSION_CONFIG_MIGRATION_REQUIRED_REASON;
    const validCurrent = current?.ok && Number.isSafeInteger(current.body.revision) &&
      (current.body.config === null ? current.body.revision === 0 :
        current.body.revision > 0 && typeof current.body.config === 'object' && !Array.isArray(current.body.config));
    const index = getStorageIndexBinding(env);
    const readiness = {
      coordinator: !bound ? 'missing' : validCurrent || migration ? 'ok' : 'unavailable',
      configAuthority: migration ? 'migration_required' : !validCurrent ? 'unavailable' :
        current.body.config === null ? 'seeding' : 'ok',
      storage: index?.get && index?.put ? 'ok' : 'missing',
      kek: String(env.CE_STORAGE_ENVELOPE_KEK || '').trim() ? 'ok' : 'missing',
      tokenHmac: String(env.TOKEN_HMAC_SECRET || '').trim() ? 'ok' : 'missing',
    };
    // Only return fixed status/reason strings. Coordinator diagnostics and
    // config values can contain private data and must never cross this boundary.
    const needsKek = resolvePayloadAccessControl(current?.body?.config || {}).encryption === 'worker_envelope';
    const unavailable = [];
    for (const operation of ['submit', 'publish_question', 'admin_correction', 'backup']) {
      const required = ['coordinator', 'configAuthority', 'storage',
        ...(operation === 'backup' ? ['kek'] : ['tokenHmac', ...(needsKek ? ['kek'] : [])])];
      const failed = required.find((key) => readiness[key] !== 'ok');
      if (failed) unavailable.push({ operation, reason: `${failed}_${readiness[failed]}` });
    }
    body.session = { readiness, unavailable };
    if (validCurrent && current.body.config && resolveCanonicalWorkerSessionIdHex(current.body.config)) {
      const config = current.body.config;
      const enabled = config.sessionModeProfile?.surfaces?.agentHttp === true;
      const configured = readiness.coordinator === 'ok' && readiness.configAuthority === 'ok' && readiness.tokenHmac === 'ok' &&
        !!env.GROUP_KV?.get && !!env.GROUP_KV?.put && !!env.GROUP_KV?.list && !!env.GROUP_KV?.delete && !!env.AGENT_MANAGED_ROOT_SECRET;
      const ready = enabled && configured;
      body.agentHttp = { enabled, configured, ready };
      body.agentSessionWrapped = await buildAgentHttpCapability({ config, revision: current.body.revision,
        origin: url.origin, enabled: ready, bundle: body.bundle });
      responseHeaders.set('Cache-Control', 'no-store');
    }
  }
  return Response.json(body, { headers: responseHeaders });
};

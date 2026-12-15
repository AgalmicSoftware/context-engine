import {
  CURATED_ID_LIST_KEYS,
  MAX_AGENT_INSTRUCTIONS_CHARS,
  MAX_CURATED_IDS,
  MAX_RESULTS_ADMINS,
  WORKER_CANONICAL_SET_CONFIG_KEYS,
  mergeSetConfigAi,
  sessionConfigRequiresReauthorization,
  validAgentInstructions,
  validCuratedIdList,
  validResultsAdminAddresses,
} from '../../shared/sessionConfigEdits.mjs';
import { validAgentHttpConfig } from '../../shared/agentHttpConfig.mjs';
import { DEFAULT_INTERVIEW_SETTINGS, validInterviewSettings } from '../../shared/interviewSettings.mjs';
import { normalizeSessionIdHex } from '../../shared/auth/siweMessage.mjs';
import { stableCanonicalSerialize } from '../shared/deployHelperCore.mjs';
import { isRealtimeInterviewModel } from '../../shared/realtimeInterviewConfig.mjs';
import {
  findForbiddenCloudflareDeploymentTokenPath,
  findForbiddenWorkerConfigSecretPath,
} from '../shared/workerSessionConfig.mjs';
import { validateWorkerConfigModeValues } from '../shared/workerConfigModeValidation.mjs';
import { normalizeWorkerSessionAppearance } from '../shared/sessionColorSchemeConfig.mjs';
import { validResultsAnalysisSettings } from '../../shared/resultsAnalysisSettings.mjs';
import { WORKER_GROUP_MEMBER_CEILING_MAX } from '../../shared/workerGroupJoin.mjs';
import { validateSessionContext } from '../../shared/sessionContext.mjs';
import { validateGroupAgents, validateSessionAgent } from '../../shared/sessionAgent.mjs';
import { validateAtlasQuestionSummaries } from '../../shared/atlasQuestionSummaries.mjs';
import { validateSessionLinkReading } from '../../shared/sessionLinkReading.mjs';
import { QUESTION_IDS_FIELD, QUESTION_IDS_RANDOM } from '../../shared/questions/questionId.mjs';
import { OPENROUTER_ZDR_MODES, SESSION_AI_SERVICE_TIERS } from './aiRequestPolicy.js';
import { ANSWER_STORE_COORDINATOR } from './answerStoreBinding.js';
import { AI_DAILY_LIMIT_MAX, validAiDailyLimit } from './aiRateLimitPolicy.js';
import {
  mergeWorkerConfigRecords,
  mergeWorkerLimitRecords,
  normalizeWorkerConfigRecord,
} from './sessionConfigNormalization.js';
import {
  AUTHORIZATION_EPOCH_KEY,
  incrementAuthorizationEpoch,
} from './authorizationScopeFreshness.js';

const WORKER_CANONICAL_PUBLICATION_REVISION_KEY = 'workerCanonicalPublicationRevision';
const WORKER_GROUPS_BOOTSTRAP_KEY = 'workerGroupsBootstrap';
const REGISTRY_CANONICAL_AUTHORITY_MODES = new Set(['evm_registry_canonical', 'registry_canonical']);
const WORKER_CANONICAL_SET_CONFIG_KEY_SET = new Set(WORKER_CANONICAL_SET_CONFIG_KEYS);

const toTrimmedString = (value) => (
  typeof value === 'string'
    ? value.trim()
    : value == null
      ? ''
      : String(value).trim()
);

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);
const validGroupCreationPolicy = (config) =>
  !hasOwn(config, 'groupCreationPolicy') ||
  config?.groupCreationPolicy === 'admin_only' ||
  config?.groupCreationPolicy === 'participants';
// The most members any one group may have; a group's own limit is capped at it.
const validGroupMemberCeiling = (config) =>
  !hasOwn(config, 'groupMemberCeiling') ||
  (Number.isSafeInteger(config.groupMemberCeiling) && config.groupMemberCeiling >= 0 &&
    config.groupMemberCeiling <= WORKER_GROUP_MEMBER_CEILING_MAX);
const validContextAdditionPolicy = (config) =>
  !hasOwn(config, 'contextAdditionPolicy') ||
  config?.contextAdditionPolicy === 'admin_only' ||
  config?.contextAdditionPolicy === 'participants';
const validAllowOrigins = (config) =>
  !hasOwn(config, 'allowOrigins') ||
  !Array.isArray(config?.allowOrigins) ||
  config.allowOrigins.every((origin) => typeof origin !== 'string' || !origin.includes('*'));
const validAppearanceConfig = (config) =>
  !hasOwn(config, 'appearance') || normalizeWorkerSessionAppearance(config.appearance) !== null;
const validResultsAnalysisSettingsConfig = (config) => {
  if (!hasOwn(config, 'resultsAnalysis')) return true;
  return validResultsAnalysisSettings(config.resultsAnalysis);
};

const validPileAutoAdvanceConfig = (config) =>
  !hasOwn(config, 'pileAutoAdvanceEnabled') || typeof config.pileAutoAdvanceEnabled === 'boolean';
// The personal analysis card: absent means off.
const validAnalysisCardConfig = (config) =>
  !hasOwn(config, 'analysisCardEnabled') || typeof config.analysisCardEnabled === 'boolean';
// The Feedback box: absent means on.
const validFeedbackConfig = (config) =>
  !hasOwn(config, 'feedbackEnabled') || typeof config.feedbackEnabled === 'boolean';
// People's names in the session: absent means on.
const validNamesConfig = (config) =>
  !hasOwn(config, 'namesEnabled') || typeof config.namesEnabled === 'boolean';
// Names shown to people signed out: absent means not.
const validNamesPublicConfig = (config) =>
  !hasOwn(config, 'namesPublic') || typeof config.namesPublic === 'boolean';
// AI agents taking part with accounts of their own: absent means they may.
const validAgentParticipationConfig = (config) =>
  !hasOwn(config, 'agentParticipationEnabled') || typeof config.agentParticipationEnabled === 'boolean';
// Answers an admin enters by hand from somewhere else: off unless true.
const validManualInputConfig = (config) =>
  !hasOwn(config, 'manualInputEnabled') || typeof config.manualInputEnabled === 'boolean';
// Signing in from an agent's link: off unless true, and then only where agents are.
const validAgentSignInLinksConfig = (config) =>
  !hasOwn(config, 'agentSignInLinksEnabled') || typeof config.agentSignInLinksEnabled === 'boolean';
// Whether the session's page offers "Continue with Google": on unless false. The page reads it; an account
// made that way is an account like any other, so the Worker checks nothing by it.
const validGoogleSignInConfig = (config) =>
  !hasOwn(config, 'googleSignInEnabled') || typeof config.googleSignInEnabled === 'boolean';
// Reading answers as data, a page at a time (/storage/answers): on unless false.
const validAnswersPullConfig = (config) =>
  !hasOwn(config, 'answersPull') || typeof config.answersPull === 'boolean';
// Context cards: absent means off.
const validContextCardsConfig = (config) =>
  !hasOwn(config, 'contextCardsEnabled') || typeof config.contextCardsEnabled === 'boolean';

const validInterviewModeConfig = (config) => {
  if (hasOwn(config, 'interviewModeEnabled') && typeof config.interviewModeEnabled !== 'boolean') return false;
  if (!hasOwn(config, 'interviewMode')) return true;
  const interview = config.interviewMode;
  if (!interview || typeof interview !== 'object' || Array.isArray(interview)) return false;
  if (Object.keys(interview).some((key) => !['enabled', 'provider', 'realtimeModel', ...Object.keys(DEFAULT_INTERVIEW_SETTINGS)].includes(key))) return false;
  if (!validInterviewSettings(interview)) return false;
  if (hasOwn(interview, 'enabled') && typeof interview.enabled !== 'boolean') return false;
  if (hasOwn(interview, 'provider') && interview.provider !== 'openai') return false;
  if (
    hasOwn(interview, 'realtimeModel') &&
    !isRealtimeInterviewModel(interview.realtimeModel)
  ) return false;
  return true;
};

const getWorkerAuthorityMode = (config) => toTrimmedString(
  config?.sessionModeProfile?.authority?.mode,
).toLowerCase();

const workerCanonicalUsesOnChainSbt = (config) => {
  const profile = config?.sessionModeProfile;
  if (profile?.authorization?.mechanisms?.includes?.('sbt_onchain')) return true;
  const conditionSources = [
    profile?.encryption?.accessConditions,
    profile?.storage?.payloadAccessControl?.accessConditions,
  ];
  return conditionSources.some((source) =>
    source?.conditions?.some?.((condition) => condition?.kind === 'sbt_onchain'));
};

const workerCanonicalUsesChain = (config) => (
  workerCanonicalUsesOnChainSbt(config) ||
  config?.sessionModeProfile?.encryption?.mode === 'lit'
);

const validateWorkerCanonicalIncomingFields = ({ incomingConfig, mergedConfig } = {}) => {
  if (getWorkerAuthorityMode(mergedConfig) !== 'worker_canonical') return { ok: true };
  const unsupportedKey = Object.keys(incomingConfig || {}).find(
    (key) => !WORKER_CANONICAL_SET_CONFIG_KEY_SET.has(key),
  );
  if (unsupportedKey) {
    return {
      ok: false,
      status: 400,
      error: `Unsupported worker-canonical session config field: ${unsupportedKey}.`,
    };
  }
  const usesOnChainSbt = workerCanonicalUsesOnChainSbt(mergedConfig);
  const sbtOnlyKeys = ['defaultSbtTags', 'defaultFeaturedSBTs', 'autoFeatureSBTsBySessionSlug'];
  const unsupportedSbtKey = sbtOnlyKeys.find((key) => hasOwn(incomingConfig, key) && !usesOnChainSbt);
  if (unsupportedSbtKey) {
    return {
      ok: false,
      status: 400,
      error: `Worker-native Group sessions do not accept ${unsupportedSbtKey}.`,
    };
  }
  if (hasOwn(incomingConfig, 'networkChainId') && !workerCanonicalUsesChain(mergedConfig)) {
    return {
      ok: false,
      status: 400,
      error: 'Worker-native Group sessions do not accept networkChainId.',
    };
  }
  if (hasOwn(incomingConfig, 'contracts')) {
    const contractKeys = Object.keys(incomingConfig?.contracts || {});
    if (!usesOnChainSbt || contractKeys.some((key) => key !== 'sbtFactory')) {
      return {
        ok: false,
        status: 400,
        error: 'Worker-canonical sessions accept only the on-chain SBT Group Factory contract.',
      };
    }
  }
  return { ok: true };
};

const normalizeCanonicalSessionId = (value) => normalizeSessionIdHex(value).slice(2);

const resolveCanonicalSessionIdentity = (config) => {
  const rawValues = ['sessionId', 'sessionIdHex']
    .filter((key) => hasOwn(config, key) && toTrimmedString(config?.[key]))
    .map((key) => config[key]);
  const normalizedValues = rawValues.map(normalizeCanonicalSessionId);
  const uniqueValues = new Set(normalizedValues.filter(Boolean));
  return {
    invalid: normalizedValues.some((value) => !value) || uniqueValues.size > 1,
    value: uniqueValues.size === 1 ? [...uniqueValues][0] : '',
  };
};

export const resolveSessionConfigSessionIdHex = (config) => {
  const identity = resolveCanonicalSessionIdentity(config);
  return !identity.invalid && identity.value ? `0x${identity.value}` : '';
};

export const resolveCanonicalWorkerSessionIdHex = resolveSessionConfigSessionIdHex;

const normalizeConfigRevision = (value) => {
  if (typeof value !== 'string' || value !== value.trim()) return '';
  return /^[a-z0-9._:-]{1,128}$/i.test(value) ? value : '';
};

// A Worker URL names its origin: a trailing slash, letter case or the default
// port does not move the session to another Worker. Any other path stays
// part of the identity.
const normalizeWorkerUrlIdentity = (value) => {
  const raw = toTrimmedString(value);
  try {
    const url = new URL(raw);
    return url.pathname === '/' && !url.search && !url.hash ? url.origin : url.href;
  } catch {
    return raw;
  }
};

const changesInitializedWorkerCanonicalIdentity = ({ existingConfig, mergedConfig } = {}) => {
  if (getWorkerAuthorityMode(existingConfig) !== 'worker_canonical') return false;
  if (getWorkerAuthorityMode(mergedConfig) !== 'worker_canonical') return true;

  const existingSessionIdentity = resolveCanonicalSessionIdentity(existingConfig);
  const mergedSessionIdentity = resolveCanonicalSessionIdentity(mergedConfig);
  if (existingSessionIdentity.invalid || mergedSessionIdentity.invalid) return true;
  if (existingSessionIdentity.value && mergedSessionIdentity.value !== existingSessionIdentity.value) return true;

  return [['slug', toTrimmedString], ['corsWorkerUrl', normalizeWorkerUrlIdentity]].some(([key, normalize]) => {
    const existingValue = normalize(existingConfig?.[key]);
    return !!existingValue && normalize(mergedConfig?.[key]) !== existingValue;
  });
};

const changesInitializedRegistryCanonicalIdentity = ({ existingConfig, mergedConfig } = {}) => {
  if (!REGISTRY_CANONICAL_AUTHORITY_MODES.has(getWorkerAuthorityMode(existingConfig))) return false;
  const existingSessionIdentity = resolveCanonicalSessionIdentity(existingConfig);
  const mergedSessionIdentity = resolveCanonicalSessionIdentity(mergedConfig);
  if (existingSessionIdentity.invalid || mergedSessionIdentity.invalid) return true;
  return !!existingSessionIdentity.value && mergedSessionIdentity.value !== existingSessionIdentity.value;
};

const resolveWorkerCanonicalPublicationWrite = ({
  existingConfig,
  incomingConfig,
  mergedConfig,
} = {}) => {
  if (hasOwn(incomingConfig, WORKER_CANONICAL_PUBLICATION_REVISION_KEY)) {
    return { ok: false, status: 400, error: 'Worker-canonical publication state is server-managed.' };
  }
  if (getWorkerAuthorityMode(mergedConfig) !== 'worker_canonical') {
    return { ok: true, config: mergedConfig };
  }

  const existingPublicationRevision = normalizeConfigRevision(
    existingConfig?.[WORKER_CANONICAL_PUBLICATION_REVISION_KEY],
  );
  const incomingHasRevision = hasOwn(incomingConfig, 'configRevision');
  const incomingRevision = incomingHasRevision ? normalizeConfigRevision(incomingConfig?.configRevision) : '';
  if (incomingHasRevision && !incomingRevision) {
    return { ok: false, status: 400, error: 'Worker config revision is invalid.' };
  }
  if (existingPublicationRevision && incomingHasRevision && incomingRevision !== existingPublicationRevision) {
    return { ok: false, status: 409, error: 'Worker-canonical publication is already finalized.' };
  }
  if (existingPublicationRevision && incomingRevision === existingPublicationRevision) {
    if (stableCanonicalSerialize(mergedConfig) !== stableCanonicalSerialize(existingConfig)) {
      return {
        ok: false,
        status: 409,
        error: 'Worker-canonical publication revision was reused with different config.',
      };
    }
    return { ok: true, skipPersistence: true, config: existingConfig };
  }

  const publicationRevision = existingPublicationRevision || incomingRevision;
  if (!publicationRevision) return { ok: true, config: mergedConfig };
  return {
    ok: true,
    config: {
      ...mergedConfig,
      [WORKER_CANONICAL_PUBLICATION_REVISION_KEY]: publicationRevision,
    },
  };
};

// Each settings check and its refusal, in the order they answer. Set-config
// runs them on the settings sent, and every mutation runs them again on the
// merged record. Limits arrive by their own mutation, so the daily AI limit
// is checked on the merged record only.
const SETTINGS_CHECKS = Object.freeze([
  [(config) => !findForbiddenCloudflareDeploymentTokenPath(config), 'Cloudflare deployment tokens are not allowed in session config.'],
  [(config) => !findForbiddenWorkerConfigSecretPath(config), 'Secret-like values are not allowed in public session config fields.'],
  [validAgentHttpConfig, 'Invalid agent configuration.'],
  [validAllowOrigins, 'Worker CORS allowlists must contain exact origins.'],
  [validGroupCreationPolicy, 'Invalid group creation policy.'],
  [validContextAdditionPolicy, 'Invalid context addition policy.'],
  [validGroupMemberCeiling, `groupMemberCeiling must be a whole number from 1 to ${WORKER_GROUP_MEMBER_CEILING_MAX}, or 0 for none.`],
  [validAppearanceConfig, 'Invalid session appearance config.'],
  [validPileAutoAdvanceConfig, 'Invalid pile auto-advance config.'],
  [validAnalysisCardConfig, 'analysisCardEnabled must be true or false.'],
  [validFeedbackConfig, 'feedbackEnabled must be true or false.'],
  [validNamesConfig, 'namesEnabled must be true or false.'],
  [validNamesPublicConfig, 'namesPublic must be true or false.'],
  [validContextCardsConfig, 'contextCardsEnabled must be true or false.'],
  [validAgentParticipationConfig, 'agentParticipationEnabled must be true or false.'],
  [validAgentSignInLinksConfig, 'agentSignInLinksEnabled must be true or false.'],
  [validManualInputConfig, 'manualInputEnabled must be true or false.'],
  [validGoogleSignInConfig, 'googleSignInEnabled must be true or false.'],
  [validAnswersPullConfig, 'answersPull must be true or false.'],
  [validAiDailyLimit, `limits.aiPerWalletPerDay must be a whole number from 0 to ${AI_DAILY_LIMIT_MAX}, or empty.`, { mergedOnly: true }],
  [validInterviewModeConfig, 'Invalid interview mode config.'],
  [validResultsAnalysisSettingsConfig, 'Invalid results analysis settings config.'],
]);
const refuseInvalidSettings = (config, { merged = false } = {}) => {
  const failed = SETTINGS_CHECKS.find(([valid, , options]) => (merged || !options?.mergedOnly) && !valid(config));
  return failed ? { ok: false, status: 400, error: failed[1] } : null;
};

export const applySessionConfigMutation = ({ existingConfig, mutation, slug } = {}) => {
  const authorityExisting = normalizeWorkerConfigRecord(existingConfig) || {};
  let existing = normalizeWorkerConfigRecord(existingConfig, { slug }) || {};
  const storedModel = existing?.interviewMode?.realtimeModel;
  const migrateStoredModel = typeof storedModel === 'string' &&
    /^gpt-realtime(?:-[a-z0-9.]+)*$/i.test(storedModel) && !isRealtimeInterviewModel(storedModel);
  if (migrateStoredModel) {
    // Old writes allowed these aliases; their runtime already uses the Worker's
    // default. Drop the stored value, never write the default: older Workers
    // refuse every save while a model they don't take (gpt-live-1.1) is stored.
    const { realtimeModel: _legacyModel, ...interviewMode } = existing.interviewMode;
    existing = { ...existing, interviewMode };
  }
  const kind = toTrimmedString(mutation?.kind);
  let incomingConfig;
  let mergedConfig;

  if (kind === 'set-config') {
    incomingConfig = mutation?.incomingConfig && typeof mutation.incomingConfig === 'object'
      ? mutation.incomingConfig
      : null;
    if (!incomingConfig) return { ok: false, status: 400, error: 'Missing config.' };
    // Stored records are trimmed on read; new input must satisfy the shared
    // grammar before merge normalization can hide padding or malformed IDs.
    if (resolveCanonicalSessionIdentity(incomingConfig).invalid) {
      return { ok: false, status: 400, error: 'Invalid session identity.' };
    }
    if (migrateStoredModel && incomingConfig?.interviewMode?.realtimeModel === storedModel) {
      const { realtimeModel: _legacyModel, ...interviewMode } = incomingConfig.interviewMode;
      incomingConfig = { ...incomingConfig, interviewMode };
    }
    if (hasOwn(incomingConfig, AUTHORIZATION_EPOCH_KEY)) {
      return { ok: false, status: 400, error: 'Authorization epoch is server-managed.' };
    }
    if (
      hasOwn(incomingConfig, WORKER_GROUPS_BOOTSTRAP_KEY) &&
      (
        !hasOwn(authorityExisting, WORKER_GROUPS_BOOTSTRAP_KEY) ||
        stableCanonicalSerialize(incomingConfig[WORKER_GROUPS_BOOTSTRAP_KEY]) !==
          stableCanonicalSerialize(authorityExisting[WORKER_GROUPS_BOOTSTRAP_KEY])
      )
    ) {
      return { ok: false, status: 400, error: 'Worker Group bootstrap state is server-managed.' };
    }
    const refusedSent = refuseInvalidSettings(incomingConfig);
    if (refusedSent) return refusedSent;
    const invalidIdList = CURATED_ID_LIST_KEYS.find(
      (key) => hasOwn(incomingConfig, key) && !validCuratedIdList(incomingConfig[key]),
    );
    if (invalidIdList) {
      return {
        ok: false,
        status: 400,
        error: `${invalidIdList} must be a list of at most ${MAX_CURATED_IDS} IDs.`,
      };
    }
    if (hasOwn(incomingConfig, 'resultsAdminAddresses') && !validResultsAdminAddresses(incomingConfig.resultsAdminAddresses)) {
      return {
        ok: false,
        status: 400,
        error: `resultsAdminAddresses must list at most ${MAX_RESULTS_ADMINS} different addresses.`,
      };
    }
    if (hasOwn(incomingConfig, 'sessionDirectory') && !['off', 'link', 'listed'].includes(incomingConfig.sessionDirectory)) {
      return { ok: false, status: 400, error: 'Invalid session directory choice.' };
    }
    if (hasOwn(incomingConfig, 'agentInstructions') && !validAgentInstructions(incomingConfig.agentInstructions)) {
      return {
        ok: false,
        status: 400,
        error: `agentInstructions must be text of at most ${MAX_AGENT_INSTRUCTIONS_CHARS} characters.`,
      };
    }
    // Only a sent context is checked, so a stored one from before these limits
    // never blocks an unrelated edit. The stored form is the writer's output.
    if (hasOwn(incomingConfig, 'sessionContext')) {
      const context = validateSessionContext(incomingConfig.sessionContext);
      if (!context.ok) return { ok: false, status: 400, error: `Invalid session context: ${context.errors[0].message}` };
      incomingConfig = { ...incomingConfig, sessionContext: context.value };
    }
    // null puts every atlas question summary setting back to its default.
    if (hasOwn(incomingConfig, 'atlasQuestionSummaries') && incomingConfig.atlasQuestionSummaries !== null) {
      const summaries = validateAtlasQuestionSummaries(incomingConfig.atlasQuestionSummaries);
      if (!summaries.ok) return { ok: false, status: 400, error: summaries.error };
      incomingConfig = { ...incomingConfig, atlasQuestionSummaries: summaries.value };
    }
    // null puts every link reading setting back to its default.
    if (hasOwn(incomingConfig, 'sessionLinkReading') && incomingConfig.sessionLinkReading !== null) {
      const reading = validateSessionLinkReading(incomingConfig.sessionLinkReading);
      if (!reading.ok) return { ok: false, status: 400, error: reading.error };
      incomingConfig = { ...incomingConfig, sessionLinkReading: reading.value };
    }
    // OpenAI's processing tier for the session's text calls; null is the default.
    const serviceTier = incomingConfig.ai && typeof incomingConfig.ai === 'object' ? incomingConfig.ai.serviceTier : undefined;
    if (serviceTier !== undefined && serviceTier !== null && !SESSION_AI_SERVICE_TIERS.includes(serviceTier)) {
      return { ok: false, status: 400, error: `ai.serviceTier must be one of ${SESSION_AI_SERVICE_TIERS.join(', ')}.` };
    }
    // Whether OpenRouter may route only to providers with zero data retention; null is the default, only.
    const zdr = incomingConfig.ai && typeof incomingConfig.ai === 'object' ? incomingConfig.ai.openrouterZdr : undefined;
    if (zdr !== undefined && zdr !== null && !OPENROUTER_ZDR_MODES.includes(zdr)) {
      return { ok: false, status: 400, error: `ai.openrouterZdr must be one of ${OPENROUTER_ZDR_MODES.join(', ')}.` };
    }
    if (hasOwn(incomingConfig, 'sessionAgent')) {
      const sessionAgent = validateSessionAgent(incomingConfig.sessionAgent);
      if (!sessionAgent.ok) return { ok: false, status: 400, error: `Invalid Session Agent setting: ${sessionAgent.errors[0].message}` };
      incomingConfig = { ...incomingConfig, sessionAgent: sessionAgent.value };
    }
    if (hasOwn(incomingConfig, 'groupAgents')) {
      const groupAgents = validateGroupAgents(incomingConfig.groupAgents);
      if (!groupAgents.ok) return { ok: false, status: 400, error: `Invalid group agents setting: ${groupAgents.error}` };
      incomingConfig = { ...incomingConfig, groupAgents: groupAgents.value };
    }
    // A patch may update the profile without resending the already-persisted
    // canonical storage object. The complete merged record below remains
    // strict and is the only record eligible for persistence.
    const incomingModeValidation = validateWorkerConfigModeValues(incomingConfig, {
      allowPartialProfileStorage: true,
    });
    if (!incomingModeValidation.ok) {
      return {
        ok: false,
        status: 400,
        error: `Invalid session config mode at ${incomingModeValidation.path}.`,
      };
    }
    // Merged after the checks above, so they judge only what was sent; the
    // complete record is checked again below.
    if (hasOwn(incomingConfig, 'ai')) {
      incomingConfig = { ...incomingConfig, ai: mergeSetConfigAi(existing.ai, incomingConfig.ai) };
    }
    mergedConfig = mergeWorkerConfigRecords({ existingConfig: existing, incomingConfig, slug });
    // The Session Agent is off when there is no setting, so null removes it.
    if (mergedConfig.sessionAgent === null) delete mergedConfig.sessionAgent;
    if (mergedConfig.groupAgents === null) delete mergedConfig.groupAgents;
    if (mergedConfig.atlasQuestionSummaries === null) delete mergedConfig.atlasQuestionSummaries;
    if (mergedConfig.sessionLinkReading === null) delete mergedConfig.sessionLinkReading;
  } else if (kind === 'set-limits') {
    const incomingLimits = mutation?.incomingLimits && typeof mutation.incomingLimits === 'object'
      ? mutation.incomingLimits
      : null;
    if (!incomingLimits) return { ok: false, status: 400, error: 'Missing limits.' };
    incomingConfig = { limits: incomingLimits };
    mergedConfig = mergeWorkerLimitRecords({ existingConfig: existing, incomingLimits, slug });
  } else if (kind === 'merge-lit-credentials') {
    const litCredentials = mutation?.litCredentials && typeof mutation.litCredentials === 'object'
      ? mutation.litCredentials
      : null;
    if (!litCredentials) return { ok: false, status: 400, error: 'Missing Lit credentials.' };
    incomingConfig = {
      litCredentials: {
        ...((existing.litCredentials && typeof existing.litCredentials === 'object')
          ? existing.litCredentials
          : {}),
        ...litCredentials,
      },
    };
    mergedConfig = mergeWorkerConfigRecords({ existingConfig: existing, incomingConfig, slug });
  } else {
    return { ok: false, status: 400, error: 'Unsupported session config mutation.' };
  }

  // Validate the complete merged record before persistence. This covers limit
  // and Lit-descriptor mutations as well as set-config, so a rejected
  // secret-like value never lands in public config storage.
  const refusedMerged = refuseInvalidSettings(mergedConfig, { merged: true });
  if (refusedMerged) return refusedMerged;
  const mergedModeValidation = validateWorkerConfigModeValues(mergedConfig);
  if (!mergedModeValidation.ok) {
    return {
      ok: false,
      status: 400,
      error: `Invalid session config mode at ${mergedModeValidation.path}.`,
    };
  }
  if (kind === 'set-config') {
    const fieldValidation = validateWorkerCanonicalIncomingFields({
      incomingConfig,
      mergedConfig,
    });
    if (!fieldValidation.ok) return fieldValidation;
  }

  if (changesInitializedWorkerCanonicalIdentity({ existingConfig: authorityExisting, mergedConfig })) {
    return {
      ok: false,
      status: 409,
      error: 'Worker-canonical session identity cannot be changed after initialization.',
    };
  }
  // Where a session keeps its answers decides where every answer is read
  // from, so it is chosen by the save that creates the session and never
  // changed after. The coordinator refuses it on any later save.
  const answerStore = mergedConfig.answerStore;
  if (hasOwn(authorityExisting, 'answerStore') ? answerStore !== authorityExisting.answerStore : answerStore !== undefined) {
    if (hasOwn(authorityExisting, 'answerStore')) {
      return { ok: false, status: 409, error: 'answerStore cannot be changed once it is set.', reason: 'answer_store_fixed' };
    }
    if (answerStore !== ANSWER_STORE_COORDINATOR || getWorkerAuthorityMode(mergedConfig) !== 'worker_canonical' ||
        mergedConfig.sessionModeProfile?.storage?.backend !== 'cloudflare' || mergedConfig.storageProfile?.backend !== 'cloudflare') {
      return {
        ok: false,
        status: 400,
        error: `answerStore must be "${ANSWER_STORE_COORDINATOR}", in a Worker-canonical session that stores on Cloudflare.`,
      };
    }
  }
  // Which kind of ID a session's questions have is chosen the same way, so a
  // session never holds both kinds. The coordinator leaves the key out of a
  // save that comes too late to choose.
  const questionIds = mergedConfig[QUESTION_IDS_FIELD];
  if (hasOwn(authorityExisting, QUESTION_IDS_FIELD) ? questionIds !== authorityExisting[QUESTION_IDS_FIELD] : questionIds !== undefined) {
    if (hasOwn(authorityExisting, QUESTION_IDS_FIELD)) {
      return { ok: false, status: 409, error: 'questionIds cannot be changed once it is set.', reason: 'question_ids_fixed' };
    }
    if (questionIds !== QUESTION_IDS_RANDOM || getWorkerAuthorityMode(mergedConfig) !== 'worker_canonical' ||
        mergedConfig.sessionModeProfile?.storage?.backend !== 'cloudflare' || mergedConfig.storageProfile?.backend !== 'cloudflare') {
      return {
        ok: false,
        status: 400,
        error: `questionIds must be "${QUESTION_IDS_RANDOM}", in a Worker-canonical session that stores on Cloudflare.`,
      };
    }
  }
  if (changesInitializedRegistryCanonicalIdentity({ existingConfig: authorityExisting, mergedConfig })) {
    return {
      ok: false,
      status: 409,
      error: 'Registry-canonical session identity cannot be changed after initialization.',
    };
  }
  const publicationWrite = resolveWorkerCanonicalPublicationWrite({
    existingConfig: authorityExisting,
    incomingConfig,
    mergedConfig,
  });
  if (!publicationWrite?.ok || publicationWrite.skipPersistence || kind !== 'set-config') {
    return publicationWrite;
  }

  const comparisonExisting = mergeWorkerConfigRecords({
    existingConfig: authorityExisting,
    incomingConfig: {},
    slug,
  });
  if (
    stableCanonicalSerialize(publicationWrite.config) ===
    stableCanonicalSerialize(comparisonExisting)
  ) {
    return publicationWrite;
  }
  const nextEpoch = incrementAuthorizationEpoch(authorityExisting);
  if (nextEpoch === null) {
    return { ok: false, status: 409, error: 'Authorization epoch is invalid.' };
  }
  if (Object.keys(authorityExisting).length &&
      !sessionConfigRequiresReauthorization(comparisonExisting, publicationWrite.config)) return publicationWrite;
  return {
    ...publicationWrite,
    config: {
      ...publicationWrite.config,
      [AUTHORIZATION_EPOCH_KEY]: nextEpoch,
    },
  };
};

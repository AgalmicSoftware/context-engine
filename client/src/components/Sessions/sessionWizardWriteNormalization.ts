import {
  getSessionWizardInterviewValidationError,
  withNewSessionInterviewDefaults,
} from './sessionWizardInterviewValidation';
import { normalizeHostedFaucetSelection } from './sessionWizardHostedFaucet';
import { sessionDirectoryEnabled } from '../../utilities/session/sessionDirectory';
import { DEFAULT_TRANSCRIPTION_MODEL } from '../../../../shared/aiDefaults.mjs';
import { normalizeInterviewSettings } from '../../../../shared/interviewSettings.mjs';
import { validateSessionContext, type SessionContext } from '@ce-shared/sessionContext.mjs';
import { validateSessionAgent } from '@ce-shared/sessionAgent.mjs';
import { isWorkerGroupMemberCeiling, WORKER_GROUP_MEMBER_CEILING_MAX } from '@ce-shared/workerGroupJoin.mjs';
import { withoutNewInterviewDefaults } from '../../utilities/session/interviewModeWrite';
import {
  normalizeResultsAnalysisSettings,
  validResultsAnalysisSettings,
} from '../../../../shared/resultsAnalysisSettings.mjs';
import { AUTHORITY_MATRIX } from '../../utilities/session/sessionAuthorityMatrix.js';
import {
  normalizeLitMetadataNetwork,
  normalizeSessionNaming,
  stripAuthoritativeSessionGateFields,
} from '../../utilities/session/sessionMetadata.js';
import { normalizeBlockLimitsForConfig } from '../../utilities/session/blockLimits.js';
import { SESSION_WORKER_METADATA_ALIAS_KEYS } from '../../utilities/session/sessionWorkerUrlCompatibility.js';
import { sessionRegistryUtils } from '../../utilities/web3/sessionRegistry.js';
import {
  getSessionWizardContractDefaults,
  getVisibleSessionWizardContractKeys,
  sanitizeSessionWizardContracts,
} from './sessionWizardContracts.js';
import {
  SESSION_WIZARD_ONCHAIN_COMPAT_FIELD_PATHS,
  buildSessionWizardRegistrySessionFields,
  cloneValue,
  isObj,
  trimString,
} from '../../domains/sessions/registry/sessionRegistryWriteNormalization.js';
import { buildWorkerLitCredentialsConfig } from './sessionWizardWorkerSecretSupport';
import {
  isWorkerSbtGateCloudflareStorageProfile,
  normalizeSessionStorageProfileConfig,
} from './sessionWizardStorageProfile';
import {
  DEFAULT_NEW_SESSION_GROUP_CREATION_POLICY,
  normalizeGroupCreationPolicy,
} from '../../utilities/session/groupCreationPolicy';
import {
  classifySessionModeProfileSupport,
  compileSessionModeProfile,
  normalizeSessionModeProfileForWrite,
  mergeSessionModeProfileStorageAccess,
  type SessionModeProfile,
} from '../../utilities/session/sessionModeProfile';
import { resolveSessionWizardModeRequirements } from './sessionWizardModeRequirements';
import { normalizeSessionWizardDefaultFeaturedSbtMetadata } from './sessionWizardMetadataPayload';
import { normalizeSessionWizardEndsAt } from './sessionWizardSessionLifecycle';
import { normalizeSessionAppearance } from '../../utilities/ui/sessionColorSchemes';
import {
  REALTIME_INTERVIEW_PROVIDER,
  normalizeRealtimeInterviewModel,
} from '../../utilities/audio/realtimeInterviewConfig';
import {
  applySessionWizardModeFieldPolicyToPayload,
  resolveSessionWizardModeFieldPolicy,
} from './sessionWizardModeFieldPolicy';
import type {
  AnyRecord,
  ChainIdLike,
  SessionContractLike,
  SessionContractsLike,
  WorkerSecretsLike,
} from '../shellTypes';
import { displayLocale, tr } from '../../utilities/i18n/translate';
import { QUESTION_IDS_FIELD, QUESTION_IDS_RANDOM } from '@ce-shared/questions/questionId.mjs';

const WORKER_METADATA_ALIAS_KEYS = Object.freeze([
  ...SESSION_WORKER_METADATA_ALIAS_KEYS,
  'rpcUrlsByChainId',
  'scopes',
  'embeddedDeployHelperEnabled',
  'deployHelperEnabled',
]);

export { SESSION_WIZARD_ONCHAIN_COMPAT_FIELD_PATHS, buildSessionWizardRegistrySessionFields };

// The first issue is "<path>: <code>", or '' when there is none.
const unreachableProfileMessages = {
  metadata: (issue: string) =>
    issue
      ? tr('Session metadata publication requires a reachable session mode profile ({issue}).', { issue })
      : tr('Session metadata publication requires a reachable session mode profile.'),
  workerConfig: (issue: string) =>
    issue
      ? tr('Worker config publication requires a reachable session mode profile ({issue}).', { issue })
      : tr('Worker config publication requires a reachable session mode profile.'),
};

function assertReachableSessionModeProfile(
  profile: unknown,
  describe: (issue: string) => string,
): asserts profile is SessionModeProfile {
  const support = classifySessionModeProfileSupport(profile);
  if (support.status === 'reachable') return;
  const firstIssue = support.validation.issues[0];
  throw new Error(describe(firstIssue ? `${firstIssue.path || 'profile'}: ${firstIssue.code}` : ''));
}

const orderMetadataFields = (metadata: AnyRecord, fieldOrder: string[] = []): AnyRecord => {
  if (!isObj(metadata)) return metadata;
  const ordered: AnyRecord = {};
  (Array.isArray(fieldOrder) ? fieldOrder : []).forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(metadata, key)) {
      ordered[key] = metadata[key];
    }
  });
  Object.keys(metadata).forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(ordered, key)) {
      ordered[key] = metadata[key];
    }
  });
  return ordered;
};

const stripWorkerOnlyMetadataFields = (metadata: AnyRecord): AnyRecord => {
  if (!isObj(metadata)) return metadata;
  const next = cloneValue(metadata);
  [...AUTHORITY_MATRIX.workerConfig.fields, ...WORKER_METADATA_ALIAS_KEYS].forEach((key) => {
    delete next[key];
  });
  return next;
};

const defaultNormalizeAiProvider = (value: unknown, fallback = 'openai'): string => {
  const lowered = trimString(value).toLowerCase();
  return lowered || fallback;
};

const defaultNormalizeAiModels = (raw: AnyRecord = {}): AnyRecord => (isObj(raw) ? cloneValue(raw) : {});

const defaultNormalizeAiModelForProvider = (_modelType: string, _providerValue: string, modelValue: unknown): string =>
  trimString(modelValue);

const assertValidResultsAnalysisSettings = (value: unknown): void => {
  if (!validResultsAnalysisSettings(value)) {
    throw new Error(tr('Session results analysis settings are invalid.'));
  }
};

const buildSessionWizardPublicAiConfig = (value: unknown): AnyRecord => {
  const next = isObj(value) ? (cloneValue(value) as AnyRecord) : {};
  if (!isObj(next.models) || !isObj(next.models.transcription)) return next;

  const transcription = next.models.transcription as AnyRecord;
  // The draft keeps a browser-side transcription endpoint, including an empty
  // default. Worker config is public and provider endpoints belong in secrets.
  next.models.transcription = {
    ...(trimString(transcription.provider) ? { provider: trimString(transcription.provider) } : {}),
    ...(trimString(transcription.model) ? { model: trimString(transcription.model) } : {}),
  };
  return next;
};

// The draft's context in the stored form the Worker accepts (the shared
// writer: trimmed text, no blank paragraphs or link-less links, within the
// limits). Throws the first problem; null when nothing is left to publish.
export const normalizeSessionWizardContext = (value: unknown): SessionContext | null => {
  const context = isObj(value) ? value : {};
  const result = validateSessionContext({
    title: context.title ?? '',
    paragraphs: context.paragraphs ?? [],
    links: context.links ?? [],
    html: context.html ?? '',
  });
  if (!result.ok) throw new Error(result.errors[0].message);
  const normalized = result.value;
  return normalized && (normalized.title || normalized.html || normalized.paragraphs.length || normalized.links.length)
    ? normalized
    : null;
};

export const sanitizeSessionWizardMetadataPayload = (
  metadata: AnyRecord,
  {
    fieldOrder = [],
    sanitizeContracts = sanitizeSessionWizardContracts,
    normalizeAiProvider = defaultNormalizeAiProvider,
    normalizeAiModels = defaultNormalizeAiModels,
    normalizeAiModelForProvider = defaultNormalizeAiModelForProvider,
    defaultAiModels = {},
  }: {
    fieldOrder?: string[];
    sanitizeContracts?: (contracts: SessionContractsLike) => SessionContractsLike;
    normalizeAiProvider?: (value: unknown, fallback?: string) => string;
    normalizeAiModels?: (raw?: AnyRecord, fallbackProvider?: string, transcription?: unknown) => AnyRecord;
    normalizeAiModelForProvider?: (modelType: string, providerValue: string, modelValue: unknown) => string;
    defaultAiModels?: AnyRecord;
  } = {},
): AnyRecord => {
  if (!isObj(metadata)) return metadata;

  const interviewError = getSessionWizardInterviewValidationError(metadata.interviewMode);
  if (interviewError) throw new Error(interviewError);
  let next = cloneValue(metadata) as AnyRecord;
  next = stripAuthoritativeSessionGateFields(next) as AnyRecord;
  next = stripWorkerOnlyMetadataFields(next) as AnyRecord;
  // Context cards, Manual input and the Google sign-in choice are Session Worker settings; no published
  // metadata carries any of them.
  delete next.contextCardsEnabled;
  delete next.manualInputEnabled;
  delete next.googleSignInEnabled;
  next = normalizeLitMetadataNetwork(next) as AnyRecord;
  next = normalizeSessionNaming(next) as AnyRecord;
  next.sessionName = trimString(next.sessionName);
  next.sessionInfo = trimString(next.sessionInfo);
  if (isObj(next.sessionModeProfile)) {
    next.sessionModeProfile = normalizeSessionModeProfileForWrite(next.sessionModeProfile as SessionModeProfile);
  }
  if (!next.sessionName) delete next.sessionName;
  if (!next.sessionInfo) delete next.sessionInfo;
  if (!next.sessionInfoEncrypted) delete next.sessionInfoEncrypted;

  if (Object.prototype.hasOwnProperty.call(next, 'appearance')) {
    next.appearance = normalizeSessionAppearance(next.appearance);
  }
  delete next.theme;

  const headerCandidate = trimString(next.sessionHeader || next.sessionHeaderImg);
  if (headerCandidate) {
    next.sessionHeaderImg = headerCandidate;
  } else {
    delete next.sessionHeaderImg;
  }
  delete next.sessionHeader;
  delete next.orgHeader;
  delete next.orgHeaderImg;
  delete next.orderHeaderImg;

  if (isObj(next.ai)) {
    const ai = next.ai as AnyRecord;
    const fallbackProvider = normalizeAiProvider(ai.mode || ai.provider || 'openai');
    ai.models = normalizeAiModels(ai.models, fallbackProvider, ai.transcription);
    if (isObj(ai.models?.fast)) {
      const provider = normalizeAiProvider(ai.models.fast.provider || fallbackProvider || 'openai');
      ai.models.fast.provider = provider;
      ai.models.fast.model = normalizeAiModelForProvider(
        'fast',
        provider,
        ai.models.fast.model || defaultAiModels.fast,
      );
    }
    if (isObj(ai.models?.thinking)) {
      const provider = normalizeAiProvider(ai.models.thinking.provider || fallbackProvider || 'openai');
      ai.models.thinking.provider = provider;
      ai.models.thinking.model = normalizeAiModelForProvider(
        'thinking',
        provider,
        ai.models.thinking.model || defaultAiModels.thinking,
      );
    }
    delete ai.mode;
    delete ai.provider;
    delete ai.providers;
    delete ai.transcription;
    if (isObj(ai.models?.transcription)) {
      ai.models.transcription = {
        provider: normalizeAiProvider(ai.models.transcription.provider || 'openai'),
        model: trimString(ai.models.transcription.model || DEFAULT_TRANSCRIPTION_MODEL),
      };
    }
  }

  if (Object.prototype.hasOwnProperty.call(next, 'resultsAnalysis')) {
    assertValidResultsAnalysisSettings(next.resultsAnalysis);
    next.resultsAnalysis = normalizeResultsAnalysisSettings(next.resultsAnalysis);
  }

  if (Object.prototype.hasOwnProperty.call(next, 'sessionModeProfile') && !isObj(next.sessionModeProfile)) {
    throw new Error(unreachableProfileMessages.metadata(''));
  }
  if (isObj(next.sessionModeProfile)) {
    const sessionModeProfile = mergeSessionModeProfileStorageAccess(
      next.sessionModeProfile as SessionModeProfile,
      next.storageProfile,
    );
    assertReachableSessionModeProfile(sessionModeProfile, unreachableProfileMessages.metadata);
    next.sessionModeProfile = sessionModeProfile;
    const compiled = compileSessionModeProfile(sessionModeProfile);
    next.storageProfile = normalizeSessionStorageProfileConfig(compiled.storageProfile);
  } else if (Object.prototype.hasOwnProperty.call(next, 'storageProfile')) {
    next.storageProfile = normalizeSessionStorageProfileConfig(next.storageProfile);
  }

  const modeRequirements = resolveSessionWizardModeRequirements(
    isObj(next.sessionModeProfile) ? (next.sessionModeProfile as SessionModeProfile) : null,
  );
  if (modeRequirements.selected) {
    applySessionWizardModeFieldPolicyToPayload(next, resolveSessionWizardModeFieldPolicy(modeRequirements));
  }

  if (isObj(next.faucet)) {
    delete next.faucet.rpcUrl;
    delete next.faucet.privateKey;
    delete next.faucet.encryptedPrivateKey;
  }

  if (isObj(next.blockLimits)) {
    delete next.blockLimits.startDefault;
    const start = Number(next.blockLimits.start);
    const endRaw = next.blockLimits.end;
    const end = endRaw == null || endRaw === '' ? null : Number(endRaw);
    if (!Number.isFinite(start) || start <= 0) {
      throw new Error(tr('Session config requires blockLimits.start (positive block number).'));
    }
    next.blockLimits.start = start;
    next.blockLimits.end = typeof end === 'number' && Number.isFinite(end) && end > 0 && end >= start ? end : null;
  } else if (Object.prototype.hasOwnProperty.call(next, 'blockLimits')) {
    throw new Error(tr('Session config requires blockLimits.start (positive block number).'));
  }

  if (isObj(next.contracts)) {
    next.contracts = sanitizeContracts(next.contracts as SessionContractsLike);
  }

  return orderMetadataFields(next, fieldOrder);
};

export const resolveSessionWizardWorkerStorageProfilePayload = ({
  draft = {},
  deployPayload = {},
}: {
  draft?: AnyRecord | null;
  deployPayload?: AnyRecord | null;
} = {}): {
  storageProfile: AnyRecord;
  sessionModeProfile: SessionModeProfile | null;
} => {
  const resolvedDraft = isObj(draft) ? draft : {};
  const resolvedDeployPayload = isObj(deployPayload) ? deployPayload : {};
  const rawStorageProfile = resolvedDraft.storageProfile || resolvedDeployPayload.storageProfile;
  if (
    Object.prototype.hasOwnProperty.call(resolvedDraft, 'sessionModeProfile') &&
    !isObj(resolvedDraft.sessionModeProfile)
  ) {
    throw new Error(unreachableProfileMessages.workerConfig(''));
  }
  const sessionModeProfile = isObj(resolvedDraft.sessionModeProfile)
    ? (resolvedDraft.sessionModeProfile as SessionModeProfile)
    : null;
  const effectiveSessionModeProfile = sessionModeProfile
    ? mergeSessionModeProfileStorageAccess(normalizeSessionModeProfileForWrite(sessionModeProfile), rawStorageProfile)
    : null;
  if (effectiveSessionModeProfile) {
    assertReachableSessionModeProfile(effectiveSessionModeProfile, unreachableProfileMessages.workerConfig);
  }
  const compiledProfile = effectiveSessionModeProfile ? compileSessionModeProfile(effectiveSessionModeProfile) : null;
  const storageProfile = normalizeSessionStorageProfileConfig(compiledProfile?.storageProfile || rawStorageProfile);
  return {
    storageProfile,
    sessionModeProfile: effectiveSessionModeProfile,
  };
};

export const buildSessionWizardWorkerConfigPayload = ({
  slug = '',
  draft = {},
  deployPayload = {},
  workerSecrets = {},
  account = '',
  registryAddress = '',
  registryChainId = 0,
  networkChainId = 0,
  sessionId = '',
  latestChainBlock = null,
  workerUrl = '',
  resolveWorkerFaucetConfig = () => ({}),
  normalizeBlockLimits = normalizeBlockLimitsForConfig,
  getContractDefaults = getSessionWizardContractDefaults,
  getVisibleContractKeys = getVisibleSessionWizardContractKeys,
}: {
  slug?: string;
  draft?: AnyRecord;
  deployPayload?: AnyRecord;
  workerSecrets?: WorkerSecretsLike;
  account?: string;
  registryAddress?: string;
  registryChainId?: ChainIdLike;
  networkChainId?: ChainIdLike;
  sessionId?: string;
  latestChainBlock?: number | null;
  workerUrl?: string;
  resolveWorkerFaucetConfig?: () => AnyRecord;
  normalizeBlockLimits?: (blockLimits: unknown, latestBlock?: number | null) => AnyRecord | null;
  getContractDefaults?: (chainId: number) => AnyRecord;
  getVisibleContractKeys?: () => string[];
} = {}): AnyRecord => {
  const resolvedDraft = isObj(draft) ? draft : {};
  const resolvedDeployPayload = isObj(deployPayload) ? deployPayload : {};
  const interviewError = getSessionWizardInterviewValidationError(resolvedDraft.interviewMode);
  if (interviewError) throw new Error(interviewError);
  const chainId = Number(registryChainId || resolvedDraft.networkChainId || networkChainId || 0) || 0;
  const normalizedContracts: SessionContractsLike = {};
  const defaults = (getContractDefaults(chainId) || {}) as Record<string, SessionContractLike>;
  const draftContracts = isObj(resolvedDraft.contracts) ? (resolvedDraft.contracts as SessionContractsLike) : {};

  getVisibleContractKeys().forEach((key) => {
    const fromDraft = isObj(draftContracts[key]) ? draftContracts[key] : {};
    const address = trimString(fromDraft.address || defaults?.[key] || '');
    const contractChainId = Number(fromDraft.chainId || chainId || 0) || 0;
    if (!address) return;
    normalizedContracts[key] = {
      address,
      ...(contractChainId ? { chainId: contractChainId } : {}),
    };
  });

  const { storageProfile, sessionModeProfile: effectiveSessionModeProfile } =
    resolveSessionWizardWorkerStorageProfilePayload({
      draft: resolvedDraft,
      deployPayload: resolvedDeployPayload,
    });
  const modeRequirements = resolveSessionWizardModeRequirements(effectiveSessionModeProfile);
  const modeFieldPolicy = resolveSessionWizardModeFieldPolicy(modeRequirements);
  const isWorkerCanonical = modeRequirements.isWorkerCanonical;
  const usesOnChainSbt = isWorkerCanonical && modeRequirements.publish.deployPendingSbts;
  const rawWorkerAuthority = isWorkerCanonical
    ? isObj(resolvedDraft.workerAuthority)
      ? cloneValue(resolvedDraft.workerAuthority)
      : isObj(resolvedDeployPayload.workerAuthority)
        ? cloneValue(resolvedDeployPayload.workerAuthority)
        : {
            version: 1,
            participantScopes: ['ai', 'transcribe', 'storage', 'groups', 'fetch'],
            anonymousScopes: [],
          }
    : undefined;
  const workerAuthority = normalizeHostedFaucetSelection({
    ...resolvedDraft,
    sessionModeProfile: effectiveSessionModeProfile,
    networkChainId: chainId,
    workerAuthority: rawWorkerAuthority,
  }).workerAuthority;
  const publishedAppearance = Object.prototype.hasOwnProperty.call(resolvedDraft, 'appearance')
    ? normalizeSessionAppearance(resolvedDraft.appearance)
    : null;
  const publishedContext = normalizeSessionWizardContext(resolvedDraft.sessionContext);
  const next: AnyRecord = {
    slug: trimString(slug),
    adminAddress: trimString(resolvedDeployPayload.adminAddress || account),
    sessionName: trimString(resolvedDraft.sessionName),
    sessionInfo: trimString(resolvedDraft.sessionInfo),
    sessionHeaderImg: trimString(resolvedDraft.sessionHeader || resolvedDraft.sessionHeaderImg),
    ...(publishedAppearance ? { appearance: publishedAppearance } : {}),
    ...(publishedContext ? { sessionContext: publishedContext } : {}),
    interviewModeEnabled: resolvedDraft.interviewModeEnabled !== false,
    interviewMode: withoutNewInterviewDefaults({
      ...normalizeInterviewSettings(withNewSessionInterviewDefaults(resolvedDraft.interviewMode)),
      enabled: resolvedDraft.interviewModeEnabled !== false,
      provider: REALTIME_INTERVIEW_PROVIDER,
      realtimeModel: normalizeRealtimeInterviewModel(
        isObj(resolvedDraft.interviewMode) ? resolvedDraft.interviewMode.realtimeModel : undefined,
      ),
    }),
    resultsAnalysis: (() => {
      const value = resolvedDraft.resultsAnalysis;
      assertValidResultsAnalysisSettings(value);
      return normalizeResultsAnalysisSettings(value);
    })(),
    defaultTags: trimString(resolvedDraft.defaultTags),
    defaultGroupTags: trimString(resolvedDraft.defaultGroupTags),
    questionsGenPrompt: trimString(resolvedDraft.questionsGenPrompt),
    defaultFilterState: cloneValue(resolvedDraft.defaultFilterState ?? null),
    groupCreationPolicy: normalizeGroupCreationPolicy(
      resolvedDraft.groupCreationPolicy,
      DEFAULT_NEW_SESSION_GROUP_CREATION_POLICY,
    ),
    ai: buildSessionWizardPublicAiConfig(resolvedDraft.ai),
    registryAddress: isWorkerCanonical ? '' : trimString(resolvedDeployPayload.registryAddress || registryAddress),
    registryChainId: isWorkerCanonical
      ? 0
      : Number(resolvedDeployPayload.registryChainId || registryChainId || chainId || 0) || 0,
    networkChainId: modeRequirements.requiresRpc ? chainId || null : isWorkerCanonical ? null : chainId || null,
    corsWorkerUrl: trimString(workerUrl || resolvedDeployPayload.corsWorkerUrl || resolvedDraft.corsWorkerUrl),
    rpcUrl: !isWorkerCanonical || modeRequirements.requiresRpc ? trimString(resolvedDeployPayload.rpcUrl) : '',
    rpcUrlsByChainId:
      (!isWorkerCanonical || modeRequirements.requiresRpc) && isObj(resolvedDeployPayload.rpcUrlsByChainId)
        ? cloneValue(resolvedDeployPayload.rpcUrlsByChainId)
        : {},
    allowOrigins: Array.isArray(resolvedDeployPayload.allowOrigins)
      ? cloneValue(resolvedDeployPayload.allowOrigins)
      : [],
    limits: isObj(resolvedDeployPayload.limits) ? cloneValue(resolvedDeployPayload.limits) : {},
    scopes: isObj(resolvedDeployPayload.scopes) ? cloneValue(resolvedDeployPayload.scopes) : {},
    faucet:
      !isWorkerCanonical && isObj(resolvedDeployPayload.faucet)
        ? cloneValue(resolvedDeployPayload.faucet)
        : !isWorkerCanonical
          ? cloneValue(resolveWorkerFaucetConfig())
          : {},
    litCredentials:
      isWorkerSbtGateCloudflareStorageProfile(storageProfile) ||
      (modeRequirements.selected && !modeRequirements.requiresLit)
        ? {}
        : buildWorkerLitCredentialsConfig(workerSecrets),
    ...(effectiveSessionModeProfile ? { sessionModeProfile: cloneValue(effectiveSessionModeProfile) } : {}),
    ...(workerAuthority ? { workerAuthority } : {}),
    ...(isObj(resolvedDraft.agentSessionWrapped)
      ? { agentSessionWrapped: cloneValue(resolvedDraft.agentSessionWrapped) }
      : {}),
    storageProfile,
  };

  if (isWorkerCanonical) {
    // Older drafts can contain 'listed'. New sessions only offer a public link or no directory entry.
    if (sessionDirectoryEnabled()) next.sessionDirectory = resolvedDraft.sessionDirectory === 'off' ? 'off' : 'link';
    // set-config merges fields, so a blank end time is sent as '' to clear one
    // an earlier verification stored. Omitting it would keep the old time.
    next.sessionEndsAt = normalizeSessionWizardEndsAt(resolvedDraft.sessionEndsAt);
    // Blank instructions for AI agents are left out, as older Workers refuse the
    // field; the config writers send '' when the Worker's config already has it.
    const agentInstructions = trimString(resolvedDraft.agentInstructions);
    if (agentInstructions) next.agentInstructions = agentInstructions;
    // In the form the Worker stores, so the readback matches. Off is left out,
    // as older Workers refuse the field; the config writers send null when the
    // Worker's config already has one.
    const sessionAgent = validateSessionAgent(resolvedDraft.sessionAgent ?? null);
    if (!sessionAgent.ok) {
      throw new Error(tr('Fix the Session Agent: {problem}', { problem: sessionAgent.errors[0].message }));
    }
    if (sessionAgent.value) next.sessionAgent = sessionAgent.value;
    // Context cards. Off is left out, as older Workers refuse the field; the
    // config writers then keep whatever the Worker's config already holds.
    if (resolvedDraft.contextCardsEnabled === true) next.contextCardsEnabled = true;
    // Manual input, the same way: only a ticked box is sent.
    if (resolvedDraft.manualInputEnabled === true) next.manualInputEnabled = true;
    // Every session this page makes asks for random question IDs. The save (withStoredConfigKept) sends
    // the key only to a Worker that keeps it, and such a Worker takes it only as the session is made.
    next[QUESTION_IDS_FIELD] = QUESTION_IDS_RANDOM;
    // The Google sign-in choice, where the page states one: a box never moved states none. The save
    // (withStoredConfigKept) decides what a Worker is sent.
    if (typeof resolvedDraft.googleSignInEnabled === 'boolean') {
      next.googleSignInEnabled = resolvedDraft.googleSignInEnabled;
    }
    // Blank sets no ceiling and is left out, so a Worker without the setting takes the session.
    const ceiling = trimString(resolvedDraft.groupMemberCeiling);
    if (ceiling) {
      if (!isWorkerGroupMemberCeiling(Number(ceiling))) {
        throw new Error(
          tr('Most members in a group: a whole number from 1 to {max}.', {
            max: WORKER_GROUP_MEMBER_CEILING_MAX.toLocaleString(displayLocale('en-US')),
          }),
        );
      }
      next.groupMemberCeiling = Number(ceiling);
    }
    // The analysis card. Its box starts ticked, so a new session has the card
    // unless the box is unticked. Off is left out, as older Workers refuse the
    // field. The config writers leave `true` out too for a Worker without the
    // card and for a session that exists and never saved the switch: a ticked
    // default is not a choice.
    if (resolvedDraft.analysisCardEnabled !== false) next.analysisCardEnabled = true;
    if (usesOnChainSbt) {
      next.defaultSbtTags = trimString(resolvedDraft.defaultSbtTags);
      next.defaultFeaturedSBTs = normalizeSessionWizardDefaultFeaturedSbtMetadata(resolvedDraft.defaultFeaturedSBTs);
      next.autoFeatureSBTsBySessionSlug = resolvedDraft.autoFeatureSBTsBySessionSlug !== false;
    }
    delete next.registryAddress;
    delete next.registryChainId;
    delete next.faucet;
    delete next.rpcUrl;
    delete next.rpcUrlsByChainId;
    if (!modeRequirements.requiresRpc) delete next.networkChainId;
    if (!modeRequirements.requiresLit) {
      delete next.litCredentials;
    }
  }

  if (
    typeof resolvedDeployPayload.embeddedDeployHelperEnabled === 'boolean' ||
    typeof resolvedDraft.embeddedDeployHelperEnabled === 'boolean'
  ) {
    next.embeddedDeployHelperEnabled =
      (resolvedDeployPayload.embeddedDeployHelperEnabled ?? resolvedDraft.embeddedDeployHelperEnabled) !== false;
  }

  const blockLimits = !isWorkerCanonical ? normalizeBlockLimits(resolvedDraft.blockLimits, latestChainBlock) : null;
  if (blockLimits) {
    next.blockLimits = blockLimits;
  }
  if (!isWorkerCanonical && Object.keys(normalizedContracts).length) {
    next.contracts = normalizedContracts;
  } else if (usesOnChainSbt && normalizedContracts.sbtFactory) {
    next.contracts = {
      sbtFactory: normalizedContracts.sbtFactory,
    };
  }

  const sessionIdHex = sessionRegistryUtils.normalizeSessionIdHex(sessionId);
  if (sessionIdHex) next.sessionId = sessionIdHex;

  return modeRequirements.selected ? applySessionWizardModeFieldPolicyToPayload(next, modeFieldPolicy) : next;
};

import { createSurveyDraftContentKey } from './createSurveyDraftContent';
import { recentQuestionPayloadKey } from './surveyToolCacheState';
import { suggestTagsForQuestion, invalidateQuestionTagRequest } from './createSurveyQuestionTagActions';
/** @file CreateQuestionsAndSurveys.tsx */

import React, { Component } from 'react';
import { sha256Utf8 } from '../../utilities/crypto/sha256';
import { Button, Label, Input } from 'reactstrap';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faSpinner,
  faClipboard,
  faPlus,
  faTimes,
  faBookmark,
  faCheck,
  faPenNib,
  faExternalLinkAlt,
  faMagic,
  faExclamationCircle,
  faCaretDown,
  faCaretUp,
  faEraser,
  faQuestionCircle,
} from '@fortawesome/free-solid-svg-icons';
import QuadraticTypePreview from './QuadraticTypePreview';
import styles from './CreateQuestionsAndSurveys.module.scss';
import InterviewSuggestedQuestionPrompt from './InterviewSuggestedQuestionPrompt';
import { arweaveClient as arweaveClient } from '../../utilities/arweave/arweaveClient';
import { PromptStandInList, PromptText } from '../Shared/AiPromptStandIns';
import CETooltip from '../Shared/CETooltip';
import CEConfirmDialog from '../Shared/CEConfirmDialog';
import AutoGrowTextarea from '../Shared/AutoGrowTextarea';
import { normalizeArweaveUrl } from '../../utilities/arweave/arweaveUrls.js';
import { canonicalizeSessionSlug as normalizeSessionSlug } from '../../utilities/session/sessionSlug.js';
import contractScripts from '../../utilities/web3/chainGateway.js';
import {
  buildSbtAccessControlConditions,
  createLitHooks,
  resolveLitChain,
  getGlobalLitHooks,
  litStorage,
} from '../../utilities/crypto/litProtocol.js';
import { cryptoUtils } from '../../utilities/crypto/cryptography.js';
import { getEffectiveArweaveKey } from '../../utilities/session/resourceKeys.js';
import { sessionRegistryStore, sessionRegistryUtils } from '../../utilities/web3/sessionRegistry.js';
import { ethers } from 'ethers';
import AudioSurveyGenerator from './SurveyGenerator/SurveyGenerator';
import { getEffectiveAiConfig } from '../../utilities/ai/aiSettings.js';
import { seedGenPrompt } from '../../prompts/seedGenPrompt.js';
import { JsonButtonRow, JsonPanel, JsonToggleButton } from '../Shared/Json/JsonControls';
import GateMultiSelectLock from '../Gates/GateMultiSelectLock';
import { createLogger } from 'utilities/logging.js';
import { buildQuestionRoutePath } from '../../utilities/survey/questionRouting.js';
import type { RatingScale } from '../../utilities/survey/ratingValue';
import { stampDecryptedQuestion, stampDecryptedSurvey } from '../../utilities/survey/decryptedQuestionReader.js';
import { validateNoLockedPlaintextInPayload } from '../../utilities/arweave/noLeakPayloads.js';
import {
  attachStorageRefCompatibilityFields,
  getLegacyArweaveTxId,
  resolvePayloadStorageRef,
} from '../../utilities/storage/storageRefs.js';
import { usesCloudflareSessionStorage } from '../../utilities/storage/sessionStorageConfig.js';
import { mergeSessionContractMaps, resolveActiveSessionSlug } from '../../utilities/session/sessionNaming.js';
import {
  claimsWorkerCanonicalAuthority,
  resolveSessionCapabilityProjection,
} from '../../utilities/session/sessionCapabilityProjection';
import { E2E_TESTIDS } from '../../utilities/e2eTestIds.js';
import { subscribeCacheUpdates, updateCacheAtomic, writeCacheOptimistic } from '../../utilities/cache/cacheScripts.js';
import { applyBookmarkChange, type BookmarkList } from '../../utilities/cache/bookmarkChanges';
import { createCacheUpdateCoalescer } from '../../utilities/cache/cacheUpdateCoalescer.js';
import {
  generateQuestionId as generateSharedQuestionId,
  questionContentHash,
  questionIdFor,
  usesRandomQuestionIds,
} from '../../utilities/shared/questionUtils.mjs';
import { DEFAULT_VOICE_CREDITS } from '../../../../shared/questions/quadraticAllocation.mjs';
import { notify } from '../../utilities/ui/notify.js';
import { copyText, selectText } from '../../utilities/ui/copyText';
import { guardLeaving } from '../../utilities/ui/leaveGuards';
import { t } from '../../utilities/ui/terminology.js';
import { canonicalizeLegacySessionAlias } from '../../utilities/session/sessionDemoCompat.js';
import { chainHttpRpc, chainHttpRpcNoPath } from '../../variables/chains.js';
import { resolveMainSiteLitSessionConfig } from '../MainSite/litSessionConfig.js';
import { workerCanonicalAuthoringPort } from '../../domains/surveys/workerCanonicalAuthoringPort';
import { loadWorkerCanonicalQuestionMatcher } from '../../domains/surveys/workerCanonicalMetadataHydrationPort';
import {
  workerCanonicalCacheIdentityMatches,
  withWorkerCanonicalCacheIdentity,
} from '../../utilities/survey/workerCanonicalCacheIdentity';
import {
  resolveCreateSurveyGateOptions,
  resolveCreateSurveySessionChainId,
  resolveCreateSurveySessionConfig,
  resolveCreateSurveyTargetNetwork,
} from './createSurveySessionCapabilityHelpers';
import {
  buildAuthoringEncryptionPayload,
  buildCreateSurveyAiPromptModelLabelPatch,
  buildCreateSurveyAutoGeneratedDraftPatch,
  buildCreateSurveyAutoToolTogglePatch,
  buildCreateSurveyBookmarkedQuestionsSetPatch,
  buildCreateSurveyBookmarkedSurveysSetPatch,
  buildCreateSurveyBookmarkSetsPatch,
  buildCreateSurveyClearFormStatePatch,
  buildCreateSurveyCacheLoadedPatch,
  buildCreateSurveyClearFormConfirmPatch,
  buildCreateSurveyCopySuccessPatch,
  buildCreateSurveyDocUrlClearPatch,
  buildCreateSurveyDocUrlErrorPatch,
  buildCreateSurveyDocUrlInputPatch,
  buildCreateSurveyDocumentUrlsPatch,
  buildCreateSurveyFocusTargetPatch,
  buildCreateSurveyHashPatch,
  buildCreateSurveyMountSubmitResetPatch,
  buildCreateSurveyNetworkSwitchPatch,
  buildCreateSurveyGateObjectsAndRecipients,
  buildCreateSurveyNewQuestionDraft,
  buildCreateSurveyOpenLockKeyPatch,
  buildCreateSurveyQuestionFieldUpdateList,
  buildCreateSurveyQuestionOptionList,
  buildCreateSurveyQuestionListPatch,
  buildCreateSurveyQuestionListValidationPatch,
  buildCreateSurveyQuestionTagCommitList,
  buildCreateSurveyQuestionTagInputValueList,
  buildCreateSurveyQuestionTagRemovalList,
  buildCreateSurveyQuestionsSubmitSuccessPatch,
  buildCreateSurveySubmitGatePlan,
  buildCreateSurveySurveySubmitSuccessPatch,
  buildCreateSurveySubmitBlockingErrorPatch,
  buildCreateSurveySubmitCatchPatch,
  buildCreateSurveySubmitFailurePatch,
  buildCreateSurveySubmitProgressPatch,
  buildCreateSurveySubmitResetPatch,
  buildCreateSurveySubmitStartPatch,
  buildCreateSurveyStandaloneToggleState,
  buildCreateSurveySurveyLockGateIdsPatch,
  buildCreateSurveyTitleChangePatch,
  buildCreateSurveyValidationErrorPatch,
  combineLitRecipientAccessControlConditions,
  formatAiPromptModelLabel,
  getErrorCode,
  getErrorMessage,
  getCreateSurveyValidationError,
  isEncryptableFieldValueEmpty,
  normalizeAuthoringQuestionOptions,
  normalizeGateIds,
  normalizeGateText,
  normalizePayloadQuestionOptions,
  normalizeTagList,
  removeDuplicateCreateSurveyQuestions,
  resolvePayloadSingleSelect,
  resolveQuestionSingleSelect,
} from './createQuestionsAndSurveysHelpers.js';
import { sanitizeDocumentUrls } from './createQuestionsAndSurveysDocumentUrlHelpers';
import {
  resolveCreateQuestionsManagedCacheSeedTargets,
  resolveCreateQuestionsManagedWorkerCacheIdentity,
  hasSubmittedResourcesInManagedCache,
  readManagedCacheSnapshot,
  type CreateQuestionsManagedCacheSeedTargets,
} from './createQuestionsAndSurveysCacheHelpers';
import { buildCreateSurveyHashValue } from './createQuestionsAndSurveysSignatureHelpers';
import {
  CREATE_SURVEY_ACTION_ICON_STYLE,
  CREATE_SURVEY_AUTO_TOOL_PANEL_STYLE,
  CREATE_SURVEY_CLEAR_FORM_BUTTON_STYLE,
  CREATE_SURVEY_FREEFORM_PREVIEW_STYLE,
  CREATE_SURVEY_HEADER_ICON_STYLE,
  CREATE_SURVEY_RATING_PREVIEW_TRACK_STYLE,
  CREATE_SURVEY_SMALL_ICON_BUTTON_STYLE,
  CREATE_SURVEY_SUBMIT_ICON_STYLE,
  CREATE_SURVEY_TRAILING_TOGGLE_LABEL_STYLE,
  CREATE_SURVEY_TYPE_PREVIEW_BOX_STYLE,
  CREATE_SURVEY_TYPE_PREVIEW_HEADING_STYLE,
  CREATE_SURVEY_TYPE_PREVIEW_PILL_STYLE,
  CREATE_SURVEY_UPLOADED_QUESTION_LINK_STYLE,
  buildCreateSurveyActionLinkClassName,
  buildCreateSurveyAiPromptCopyClassName,
  buildCreateSurveyContainerClassName,
  buildCreateSurveyProgressStepClassName,
  buildCreateSurveySubmitButtonClassName,
  buildCreateSurveyTypePillClassName,
  resolveCreateSurveyBookmarkSurveyStyle,
  resolveCreateSurveyProgressFillStyle,
  resolveCreateSurveyQuestionBookmarkStyle,
  resolveCreateSurveyToggleKnobStyle,
} from './createQuestionsAndSurveysDisplayHelpers';
import { tr } from '../../utilities/i18n/translate';
export { sanitizeDocumentUrls } from './createQuestionsAndSurveysDocumentUrlHelpers';
export {
  hasSubmittedResourcesInManagedCache,
  readManagedCacheSnapshot,
  selectManagedNetBucketSnapshot,
} from './createQuestionsAndSurveysCacheHelpers';
export {
  CREATE_SURVEY_ACTION_ICON_STYLE,
  CREATE_SURVEY_AUTO_TOOL_PANEL_STYLE,
  CREATE_SURVEY_CLEAR_FORM_BUTTON_STYLE,
  CREATE_SURVEY_FREEFORM_PREVIEW_STYLE,
  CREATE_SURVEY_HEADER_ICON_STYLE,
  CREATE_SURVEY_RATING_PREVIEW_TRACK_STYLE,
  CREATE_SURVEY_SMALL_ICON_BUTTON_STYLE,
  CREATE_SURVEY_SUBMIT_ICON_STYLE,
  CREATE_SURVEY_TOGGLE_KNOB_QUESTION_STYLE,
  CREATE_SURVEY_TOGGLE_KNOB_SURVEY_STYLE,
  CREATE_SURVEY_TRAILING_TOGGLE_LABEL_STYLE,
  CREATE_SURVEY_TYPE_PREVIEW_BOX_STYLE,
  CREATE_SURVEY_TYPE_PREVIEW_HEADING_STYLE,
  CREATE_SURVEY_TYPE_PREVIEW_PILL_STYLE,
  CREATE_SURVEY_UPLOADED_QUESTION_LINK_STYLE,
  buildCreateSurveyActionLinkClassName,
  buildCreateSurveyAiPromptCopyClassName,
  buildCreateSurveyContainerClassName,
  buildCreateSurveyProgressStepClassName,
  buildCreateSurveySubmitButtonClassName,
  buildCreateSurveyTypePillClassName,
  resolveCreateSurveyBookmarkSurveyStyle,
  resolveCreateSurveyProgressFillStyle,
  resolveCreateSurveyQuestionBookmarkStyle,
  resolveCreateSurveyToggleKnobStyle,
} from './createQuestionsAndSurveysDisplayHelpers';

type GetEffectiveAiConfigForCreateSurveyArgs = {
  sessionSlug?: string;
  context?: CreateSurveyAiRequestOptions['context'];
  resolveSecrets?: boolean;
};
type EffectiveAiConfigForCreateSurvey = {
  provider?: unknown;
  model?: unknown;
  [key: string]: unknown;
};

const createSurveySha256 = sha256Utf8;
const getEffectiveAiConfigForCreateSurvey = getEffectiveAiConfig as (
  args?: GetEffectiveAiConfigForCreateSurveyArgs,
) => Promise<EffectiveAiConfigForCreateSurvey>;
const surveyLog = createLogger('surveys');

type UnknownRecord = Record<string, unknown>;
type ManagedResourceMap = Record<string, unknown>;
type ManagedCacheBucket = UnknownRecord & {
  questions?: ManagedResourceMap;
  surveys?: ManagedResourceMap;
  pendingSurveyMetadata?: ManagedResourceMap;
  surveyResponses?: ManagedResourceMap;
  surveyResponsesLatestBlock?: ManagedResourceMap;
  surveysLatestBlock?: unknown;
};
type ManagedCacheSnapshot = Record<string, ManagedCacheBucket | unknown>;
type CreateSurveySessionContracts = UnknownRecord & {
  sbtFactory?: {
    chainId?: unknown;
    [key: string]: unknown;
  };
  surveys?: {
    chainId?: unknown;
    [key: string]: unknown;
  };
};
type CreateSurveySessionRegistryConfig = UnknownRecord & {
  chainId?: unknown;
  registryChainId?: unknown;
};
type CreateSurveySessionConfigLike = UnknownRecord & {
  __registry?: CreateSurveySessionRegistryConfig;
  contracts?: CreateSurveySessionContracts;
  networkChainId?: unknown;
  sessionName?: unknown;
  slug?: unknown;
};
type CreateSurveyResolvedSessionConfig = CreateSurveySessionConfigLike & {
  contracts: unknown;
  networkChainId: number | null;
  slug: string;
};
type CreateSurveyAiRequestOptions = {
  context: {
    account?: string;
    chainId: number | null;
    providerLike?: unknown;
  };
  sessionConfig: CreateSurveyResolvedSessionConfig;
  sessionSlug: string;
};
type CreateSurveyPublicationContext = {
  sessionSlug: string;
  draftKey: string;
  submittedDraft: string;
  submittedContent: string;
  storedDraft: string | null;
  cacheTarget: CreateQuestionsManagedCacheSeedTargets;
  workerCacheIdentity: ReturnType<typeof resolveCreateQuestionsManagedWorkerCacheIdentity>;
  account: string;
  chainId: number | null;
};
type CreateSurveySubmittedSurveyCacheArgs = {
  publication?: CreateSurveyPublicationContext;
  sourceDocumentUrls?: unknown;
  sourceTitle?: unknown;
  surveyData?: unknown;
  surveyId?: unknown;
};
type CreateSurveyContractScriptsWithSession = Pick<
  ReturnType<
    typeof import('../../utilities/web3/contractScripts.surveyWriteMethods').createContractScriptsSurveyWriteMethods
  >,
  'addQuestions' | 'addSurveyWithQuestions'
> &
  Pick<
    ReturnType<typeof import('../../utilities/web3/contractHelpers').createContractHelperMethods>,
    'getLatestBlockNumber'
  >;
type CreateSurveyEffectiveArweaveOptions = NonNullable<Parameters<typeof getEffectiveArweaveKey>[0]>;
type CreateSurveyEffectiveArweaveSessionConfig = CreateSurveyEffectiveArweaveOptions extends {
  sessionConfig?: infer T;
}
  ? T
  : unknown;
const usesCloudflareSessionStorageForCreateSurvey = usesCloudflareSessionStorage as (
  sessionConfig: unknown,
  opts?: { resource?: string; encrypted?: boolean },
) => boolean;
type CreateSurveyTargetNetworkDetails = UnknownRecord & {
  blockExplorers?: {
    default?: {
      url?: string;
    };
  };
  id?: unknown;
  name?: unknown;
  nativeCurrency?: unknown;
};
type CreateSurveyTargetNetwork = CreateSurveyTargetNetworkDetails | null;
type CreateSurveyEthereumRequest = (args: { method: string; params?: unknown[] }) => Promise<unknown>;
type CreateSurveyTagInputKeyEvent = {
  key: string;
  preventDefault: () => void;
};
type CreateSurveyInputValueEvent = {
  target: {
    value: string;
  };
};
type CreateSurveyCheckboxChangeEvent = {
  target: {
    checked: boolean;
    name: string;
  };
};
type CreateSurveyDraftSaveOptions = {
  immediate?: unknown;
  overwrite?: boolean;
};
type CreateSurveyCacheWriter = (namespace: string, slug: string, value: unknown) => Promise<unknown>;
type CreateQuestionsCacheQuestionRow = UnknownRecord & {
  id?: unknown;
  questionId?: unknown;
  arweaveTxId?: unknown;
  storageRef?: unknown;
  prompt?: unknown;
  type?: unknown;
  options?: unknown;
  tags?: unknown;
  optionsEncrypted?: unknown;
  tagsEncrypted?: unknown;
  savedAtMs?: unknown;
};
type CreateQuestionsSeededQuestionRow = CreateQuestionsCacheQuestionRow & {
  id: string;
};
type SeedUploadedQuestionsCacheArgs = {
  publication?: CreateSurveyPublicationContext;
  questionDataArray?: unknown;
  uploadedQuestions?: unknown;
  sourceQuestions?: unknown;
};
type SeedUploadedQuestionsCache = (args?: SeedUploadedQuestionsCacheArgs) => Promise<boolean>;
type CacheWatchUpdateEvent = {
  namespace?: unknown;
  slug?: unknown;
  [key: string]: unknown;
};
type CreateSurveyCopySuccessStateKey =
  'copySurveyIdSuccess' | 'copySurveyLinkSuccess' | 'copyJsonSuccess' | 'aiPromptCopySuccess';
type FocusablePromptElement = HTMLInputElement | HTMLTextAreaElement;

interface CreateQuestionsAndSurveysQuestion {
  id?: string;
  uiKey?: string;
  type?: string;
  prompt?: string;
  options?: string[];
  singleSelect?: boolean;
  scale?: RatingScale;
  oneSelectionOnly?: boolean;
  associatedSurveyId?: string;
  tags?: string[];
  aiGeneratedTagsFromSource?: string[];
  currentTagInputValue?: string;
  isGeneratingTags?: boolean;
  lockGateIds?: string[] | null;
  lockGateIdsTouched?: boolean;
  [key: string]: unknown;
}

type CreateSurveyAutoGeneratedQuestionInput = {
  id?: string;
  uiKey?: string;
  type?: string;
  prompt?: string;
  options?: unknown;
  tags?: unknown;
  singleSelect?: unknown;
  scale?: RatingScale;
  voiceCredits?: unknown;
  oneSelectionOnly?: unknown;
};

// The editor, JSON preview and uploaded record must describe the same answer.
const questionAnswerSettings = (question: CreateSurveyAutoGeneratedQuestionInput) => {
  if (question.type === 'quadratic') return { voiceCredits: question.voiceCredits ?? 99 };
  if (question.type === 'rating' && question.scale) return { scale: question.scale };
  return {};
};

interface CreateQuestionsAndSurveysUploadedQuestion {
  questionId?: string;
  arweaveTxId?: string;
  storageRef?: unknown;
  id?: string;
  [key: string]: unknown;
}

type CreateSurveyRenderedQuestion = CreateQuestionsAndSurveysQuestion & {
  prompt: string;
  type: string;
  uiKey: string;
};

type CreateSurveyUploadedQuestionEntry = CreateQuestionsAndSurveysUploadedQuestion & {
  questionId: string;
};

type CreateSurveyGateOption = {
  id: string;
  label: string;
  displayLabel: string;
  badgeLabel: string;
  color: string;
  mode: string;
  requireAll: boolean;
  sbtAddresses: string[];
  sbtAddress: string;
  resourceKey: string;
  [key: string]: unknown;
};
type CreateSurveyGateDefinition = UnknownRecord & {
  id?: string;
  gateId?: unknown;
  resourceKey?: string;
  sbtAddresses?: unknown;
  sbtAddress?: unknown;
  color?: unknown;
  mode?: unknown;
  operator?: unknown;
  gateMode?: unknown;
  requireAll?: unknown;
  label?: unknown;
  name?: unknown;
  type?: unknown;
  chainId?: unknown;
  litChain?: unknown;
};
type CreateSurveyGateMap = Record<string, CreateSurveyGateDefinition>;
type CreateSurveyLitHooks = UnknownRecord & {
  saveKey?: unknown;
};
type CreateSurveyLitRecipient = {
  accessControlConditions: unknown;
  chain: unknown;
};
type CreateSurveyResourceKeyProviderLike = string | UnknownRecord | null | undefined;
type CreateSurveyGateRecipientRequirementArgs = {
  gateIds?: unknown;
  recipients?: unknown;
  scopeLabel?: unknown;
};
type CreateSurveyEncryptValueArgs = {
  contextLabel: string;
  maskedValue: unknown;
  qId?: string;
  recipients: CreateSurveyLitRecipient[];
  surveyId: unknown;
  value: unknown;
};
type CreateSurveyEncryptValueResult = {
  encrypted: unknown;
  value: unknown;
};
type CreateSurveyGateOptionsResult = {
  gateMap: CreateSurveyGateMap;
  gateOptions: CreateSurveyGateOption[];
  defaultGateId: string;
};
type CreateSurveyGateOptionsArgs = {
  isStandaloneQuestion?: unknown;
};
interface CreateQuestionsAndSurveysProps {
  account?: string;
  provider?: unknown;
  network?: UnknownRecord | null;
  loginComplete?: boolean;
  toggleLoginModal?: (open?: boolean) => void;
  activeSessionSlug?: string;
  sessionSlug?: string;
  sessionConfig?: UnknownRecord | null;
  contracts?: UnknownRecord;
  defaultTags?: string[] | string;
  documentURLs?: string[];
  networkChainId?: number | null;
  litHooks?: unknown;
  preformedQuestions?: CreateQuestionsAndSurveysQuestion[];
  preformedSurvey?: {
    title?: string;
    [key: string]: unknown;
  } | null;
  preformedMode?: 'questions' | 'survey';
  interviewQuestionReview?: boolean;
  appendPreformedQuestions?: boolean;
  questionSubmitLabel?: string;
  // Holds Submit off, such as while the Group Conversation recorder is still generating drafts.
  submitDisabled?: boolean;
  submitClassName?: string;
  /** Shown on the submit button's own line, which then takes `submitRowClassName`. */
  submitAccessory?: React.ReactNode;
  submitRowClassName?: string;
  /** The questions uploaded, as opposed to a submit that failed or was abandoned. */
  onQuestionsSubmitted?: () => void;
  miniaturized?: boolean;
  onUploadComplete?: (surveyHash: string | null) => void;
  onDraftEditedChange?: (edited: boolean) => void;
  // Each change to the draft list, edits included, which the Group Conversation recorder keeps with its recording.
  onDraftQuestionsChange?: (questions: CreateQuestionsAndSurveysQuestion[]) => void;
  // Whether a submit is in flight; reported after its uploaded drafts leave the list.
  onSubmittingChange?: (submitting: boolean) => void;
  hideSurveyQuestionToggleUntilAuthoring?: boolean;
  [key: string]: unknown;
}

interface CreateQuestionsAndSurveysState {
  title: string;
  questions: CreateQuestionsAndSurveysQuestion[];
  addingQuestionType: string;
  surveySubmitted: boolean;
  surveyHash: string;
  isSubmitting: boolean;
  progress: number;
  showJson: boolean;
  isStandaloneQuestion: boolean;
  associatedSurveyId: string;
  surveyAddedSuccessfully: boolean;
  questionsAddedSuccessfully: boolean;
  uploadedQuestions: CreateQuestionsAndSurveysUploadedQuestion[];
  // Prompt text of the last upload by lower-case question ID, for its success list only.
  uploadedQuestionPrompts: Record<string, string>;
  submissionError: string;
  copySurveyIdSuccess: boolean;
  copySurveyLinkSuccess: boolean;
  lastSubmittedSurveyId: string;
  lastSubmittedSurveyArweaveTxId: string;
  showAutoTool: boolean;
  documentURLs: string[];
  autoPopulateAiTags: boolean;
  showSubmitSteps: boolean;
  submitStep: number;
  copyJsonSuccess: boolean;
  bookmarkedQuestionsSet: Set<string>;
  bookmarkedSurveysSet: Set<string>;
  cacheLoaded: boolean;
  docURLInput: string;
  docURLError: string;
  formValidationError: string;
  draftSaveFailed: boolean;
  focusTargetUiKey: string | null;
  showAIPrompt: boolean;
  aiPromptText: string;
  aiPromptLoaded: boolean;
  aiPromptCopySuccess: boolean;
  aiPromptModelLabel: string;
  needsNetworkSwitch: boolean;
  showClearFormConfirm: boolean;
  surveyLockGateIds: string[];
  openLockKey: string;
  activeTagInputKey: string;
  activeQuadraticBudgetKey: string;
  quadraticBudgetSliderMax: number;
  [key: string]: unknown;
}

interface CacheUpdateCoalescerLike {
  schedule: () => void;
  cancel: () => void;
}

type CacheWatchCheckNow = (options?: { countPollAttempt?: boolean }) => boolean;

const isPlainObject = (value: unknown): value is UnknownRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isObjectLikeRecord = (value: unknown): value is UnknownRecord => !!value && typeof value === 'object';
const asPlainRecord = (value: unknown): UnknownRecord => (isPlainObject(value) ? value : {});
const mergePlainRecords = (...values: unknown[]): UnknownRecord =>
  values.reduce<UnknownRecord>(
    (acc, value) => ({
      ...acc,
      ...asPlainRecord(value),
    }),
    {},
  );
const firstNonEmptyString = (...values: unknown[]): unknown => values.find((value) => String(value || '').trim()) || '';
const mergeCreateSurveySessionConfigWithRegistry = ({
  sessionConfig,
  registryConfig,
  slug,
}: {
  sessionConfig: unknown;
  registryConfig: unknown;
  slug: string;
}): UnknownRecord => {
  const inputConfig = asPlainRecord(sessionConfig);
  const cachedConfig = asPlainRecord(registryConfig);
  const inputRegistry = asPlainRecord(inputConfig.__registry);
  const cachedRegistry = asPlainRecord(cachedConfig.__registry);
  const inputEncryption = asPlainRecord(inputConfig.encryption);
  const cachedEncryption = asPlainRecord(cachedConfig.encryption);
  const inputSponsored = asPlainRecord(inputConfig.sponsored);
  const cachedSponsored = asPlainRecord(cachedConfig.sponsored);

  return {
    ...cachedConfig,
    ...inputConfig,
    slug: slug || String(inputConfig.slug || cachedConfig.slug || '').trim(),
    corsWorkerUrl: firstNonEmptyString(inputConfig.corsWorkerUrl, cachedConfig.corsWorkerUrl),
    lit: mergePlainRecords(cachedConfig.lit, inputConfig.lit),
    litCredentials: mergePlainRecords(cachedConfig.litCredentials, inputConfig.litCredentials),
    contracts: mergeSessionContractMaps(cachedConfig.contracts, inputConfig.contracts),
    encryption: {
      ...cachedEncryption,
      ...inputEncryption,
      gates: mergePlainRecords(cachedEncryption.gates, inputEncryption.gates),
    },
    sponsored: {
      ...cachedSponsored,
      ...inputSponsored,
      gates: mergePlainRecords(cachedSponsored.gates, inputSponsored.gates),
    },
    __registry: {
      ...cachedRegistry,
      ...inputRegistry,
      gatesByResource: mergePlainRecords(cachedRegistry.gatesByResource, inputRegistry.gatesByResource),
    },
  };
};
const writeCreateSurveyCacheOptimistic: CreateSurveyCacheWriter = writeCacheOptimistic;
const contractScriptsForSubmit: CreateSurveyContractScriptsWithSession = contractScripts;

const DOCUMENT_URL_ERROR_TEXT = tr(
  'Document URLs must use http://, https://, a root-relative path (/...), ar://, or a supported Lit encrypted-doc URL.',
);
// A question's header names the known types in the chosen language; any other type id shows capitalized.
const QUESTION_TYPE_HEADER_LABELS = new Map([
  ['binary', tr('Binary')],
  ['rating', tr('Rating')],
  ['multichoice', tr('Multichoice')],
  ['quadratic', tr('Quadratic')],
  ['freeform', tr('Freeform')],
]);
const questionTypeHeaderLabel = (type: string): string =>
  QUESTION_TYPE_HEADER_LABELS.get(type) || type.charAt(0).toUpperCase() + type.slice(1);

const ensureManagedSurveysNet = (current: unknown = {}, netId: unknown = ''): ManagedCacheSnapshot => {
  const next: ManagedCacheSnapshot = isObjectLikeRecord(current) ? { ...current } : {};
  const netKey = String(netId || '').trim();
  if (!netKey) return next;
  const bucket: ManagedCacheBucket = isObjectLikeRecord(next[netKey]) ? { ...next[netKey] } : {};
  next[netKey] = {
    surveysLatestBlock: Number(bucket.surveysLatestBlock || 0) || 0,
    surveys: isObjectLikeRecord(bucket.surveys) ? { ...bucket.surveys } : {},
    surveyResponses: isObjectLikeRecord(bucket.surveyResponses) ? bucket.surveyResponses : {},
    surveyResponsesLatestBlock: isObjectLikeRecord(bucket.surveyResponsesLatestBlock)
      ? bucket.surveyResponsesLatestBlock
      : {},
    pendingSurveyMetadata: isObjectLikeRecord(bucket.pendingSurveyMetadata) ? { ...bucket.pendingSurveyMetadata } : {},
  };
  return next;
};

const RECENT_QUESTION_PAYLOADS_KEY = 'dg:recentQuestionPayloads';
const RECENT_QUESTION_PAYLOADS_LIMIT = 300;
const RECENT_QUESTION_PAYLOADS_TTL_MS = 12 * 60 * 60 * 1000;

// Keep a stable reference when no session config was provided. Returning a new `{}` on
// every access causes `componentDidUpdate` to think the config changed and can create
// an infinite update loop.
const EMPTY_SESSION_CONFIG: CreateSurveySessionConfigLike = {};
const CREATE_SURVEY_DRAFT_GENERAL_KEY = 'unfinishedSurvey';
const CREATE_SURVEY_DRAFT_KEY_PREFIX = `${CREATE_SURVEY_DRAFT_GENERAL_KEY}:`;
const CREATE_SURVEY_DRAFT_SAVE_DEBOUNCE_MS = 180;
const CREATE_SURVEY_COPY_SUCCESS_KEYS = Object.freeze([
  'copySurveyIdSuccess',
  'copySurveyLinkSuccess',
  'copyJsonSuccess',
  'aiPromptCopySuccess',
] as CreateSurveyCopySuccessStateKey[]);

const isCreateSurveyCopySuccessStateKey = (stateKey: unknown): stateKey is CreateSurveyCopySuccessStateKey =>
  typeof stateKey === 'string' && (CREATE_SURVEY_COPY_SUCCESS_KEYS as readonly string[]).includes(stateKey);

const getCreateSurveyDraftStorage = (): Storage | null => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch (_) {}
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch (_) {}
  return null;
};

export const buildCreateSurveyDraftStorageKey = (sessionSlug: unknown = ''): string => {
  const normalizedSlug = normalizeSessionSlug(String(sessionSlug || ''));
  return normalizedSlug ? `${CREATE_SURVEY_DRAFT_KEY_PREFIX}${normalizedSlug}` : CREATE_SURVEY_DRAFT_GENERAL_KEY;
};

class CreateQuestionsAndSurveys extends Component<CreateQuestionsAndSurveysProps, CreateQuestionsAndSurveysState> {
  _isMounted: boolean = false;
  submissionErrorRef = React.createRef<HTMLDivElement>();
  _cacheWatchTimer: ReturnType<typeof setInterval> | null = null;
  _cacheWatchUnsubscribe: (() => void) | null = null;
  _cacheWatchCoalescer: CacheUpdateCoalescerLike | null = null;
  _cacheWatchCheckNow: CacheWatchCheckNow | null = null;
  _draftSaveTimer: ReturnType<typeof setTimeout> | null = null;
  _releaseLeaveGuard: () => void = () => {};
  _copySuccessResetTimers: Partial<Record<CreateSurveyCopySuccessStateKey, ReturnType<typeof setTimeout> | null>> = {};
  _promptRefs: Record<string, FocusablePromptElement | null> = {};
  _tagInputRefs: Record<string, FocusablePromptElement | null> = {};
  _lastSavedUnfinishedSurveyJson: string | null = null;
  // Preformed drafts already added to the list (by id or prompt), so later batches append only new ones.
  _appendedPreformed = new Set((this.props.preformedQuestions || []).map((question) => question.id || question.prompt));
  _publication: CreateSurveyPublicationContext | null = null;
  _initialDraftContent = '';

  constructor(props: CreateQuestionsAndSurveysProps) {
    super(props);
    this.state = {
      title: '',
      questions: [],
      // i18n-ignore: sentinel compared as "no type chosen", never shown
      addingQuestionType: 'Question Type',
      surveySubmitted: false,
      surveyHash: '',
      isSubmitting: false,
      progress: 0,
      showJson: false,
      isStandaloneQuestion: true, // default to Questions mode
      associatedSurveyId: '',
      surveyAddedSuccessfully: false,
      questionsAddedSuccessfully: false,
      uploadedQuestions: [],
      uploadedQuestionPrompts: {},
      submissionError: '',
      copySurveyIdSuccess: false,
      copySurveyLinkSuccess: false,
      lastSubmittedSurveyId: '',
      lastSubmittedSurveyArweaveTxId: '',

      showAutoTool: true,
      documentURLs: sanitizeDocumentUrls(props.documentURLs || []),
      autoPopulateAiTags: true,

      // New UX state
      showSubmitSteps: false,
      submitStep: 0, // 0=none, 1=arweave, 2=contracts, 3=done
      copyJsonSuccess: false,
      bookmarkedQuestionsSet: new Set(),
      bookmarkedSurveysSet: new Set(),
      cacheLoaded: false,

      // Minimal manual doc URL field (single source buffer)
      docURLInput: sanitizeDocumentUrls(props.documentURLs || [])[0] || '',
      docURLError: '',
      formValidationError: '',
      draftSaveFailed: false,

      // Auto-focus target (replaces scrollTargetUiKey)
      focusTargetUiKey: null,

      // Show AI Prompt panel
      showAIPrompt: false,
      aiPromptText: '',
      aiPromptLoaded: false,
      aiPromptCopySuccess: false,
      aiPromptModelLabel: tr('Configured model'),

      // Wagmi network switch requirement
      needsNetworkSwitch: false,
      showClearFormConfirm: false,

      // Lock-driven Lit encryption
      surveyLockGateIds: [],
      openLockKey: '',
      activeTagInputKey: '',
      activeQuadraticBudgetKey: '',
      quadraticBudgetSliderMax: 999,
    };

    let initialQuestions: CreateQuestionsAndSurveysQuestion[] = [];
    if (props.preformedQuestions && props.preformedQuestions.length > 0) {
      initialQuestions = props.preformedQuestions.map((q, index) => {
        const aiTags = normalizeTagList(q.tags);
        const singleSelect = resolveQuestionSingleSelect(q);
        return {
          ...q,
          id: q.id || this.generateQuestionId(q.type, q.prompt, q.options, singleSelect, q.voiceCredits),
          uiKey: q.uiKey || `preformed-${index}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
          tags: this.state.autoPopulateAiTags ? [...aiTags] : [],
          aiGeneratedTagsFromSource: [...aiTags],
          options: normalizeAuthoringQuestionOptions(q.type, q.options),
          singleSelect,
          currentTagInputValue: '',
          isGeneratingTags: false,
        };
      });

      const nextState = this.state as CreateQuestionsAndSurveysState;
      const preformedMode = String(props.preformedMode || '')
        .trim()
        .toLowerCase();
      if (props.preformedSurvey && props.preformedSurvey.title) {
        nextState.title = props.preformedSurvey.title;
        nextState.isStandaloneQuestion = preformedMode === 'questions';
      } else if (preformedMode === 'survey') {
        nextState.isStandaloneQuestion = false;
      } else if (preformedMode === 'questions') {
        nextState.isStandaloneQuestion = true;
      } else {
        nextState.isStandaloneQuestion = !props.preformedSurvey?.title;
      }
      nextState.documentURLs = sanitizeDocumentUrls(props.documentURLs || []);
      // If props provided URLs, we don't necessarily want to pre-fill the input buffer, just the list
      nextState.docURLInput = '';
    }
    (this.state as CreateQuestionsAndSurveysState).questions = initialQuestions;
    this._initialDraftContent = createSurveyDraftContentKey(this.state);
    this._copySuccessResetTimers = {
      copySurveyIdSuccess: null,
      copySurveyLinkSuccess: null,
      copyJsonSuccess: null,
      aiPromptCopySuccess: null,
    };
  }

  componentDidMount() {
    this._isMounted = true;
    this.props.onDraftQuestionsChange?.(this.state.questions);
    window.addEventListener('beforeunload', this.handleDraftBeforeUnload);
    this._releaseLeaveGuard = guardLeaving(this.holdsUnsavedDrafts);
    if (this.state.showAIPrompt) {
      this.refreshAIPromptModelLabel();
    }
    let hydrated = false;
    if (!this.props.preformedQuestions || this.props.preformedQuestions.length === 0) {
      hydrated = this.loadFromLocalStorage();
      if (!hydrated) {
        this.updateSurveyHash();
      }
    } else {
      this.updateSurveyHash();
    }

    this.setState(buildCreateSurveyMountSubmitResetPatch());

    // Load bookmarks once for icon color feedback
    this.loadBookmarksIntoState();

    // Prime wagmi network guard state
    this.updateNeedsNetworkSwitch();
  }

  componentWillUnmount() {
    this._isMounted = false;
    window.removeEventListener('beforeunload', this.handleDraftBeforeUnload);
    this._releaseLeaveGuard();
    // Only edits schedule a save. A successful publication or Clear leaves a pristine form.
    if (this._draftSaveTimer || this.state.draftSaveFailed) this.saveToLocalStorage({ immediate: true });
    this.clearCopySuccessTimers();
    this.clearCacheWatch();
  }

  isPublicationContextCurrent = (publication: CreateSurveyPublicationContext): boolean =>
    this._isMounted &&
    normalizeSessionSlug(this.getActiveSessionSlug() || '') === publication.sessionSlug &&
    String(this.props.account || '').toLowerCase() === publication.account.toLowerCase() &&
    (resolveSessionCapabilityProjection(this.getResolvedSessionConfig()).isPureWorkerCanonical
      ? null
      : this.resolveSessionChainId()) === publication.chainId;

  isPublicationDraftCurrent = (publication: CreateSurveyPublicationContext): boolean =>
    this.isPublicationContextCurrent(publication) &&
    createSurveyDraftContentKey(this.state) === publication.submittedContent;

  clearUnfinishedSurveyDraft = (publication?: CreateSurveyPublicationContext): void => {
    const clearCurrentDraft = !publication || this.isPublicationDraftCurrent(publication);
    if (clearCurrentDraft && this._draftSaveTimer) {
      clearTimeout(this._draftSaveTimer);
      this._draftSaveTimer = null;
    }
    const storage = getCreateSurveyDraftStorage();
    if (storage) {
      const sessionSlug = normalizeSessionSlug(this.getActiveSessionSlug() || '');
      const draftKey = publication?.draftKey || buildCreateSurveyDraftStorageKey(sessionSlug);
      try {
        const storedDraft = storage.getItem(draftKey);
        const ownedDraft =
          publication && !clearCurrentDraft ? publication.storedDraft : this._lastSavedUnfinishedSurveyJson;
        if (storedDraft === ownedDraft || storedDraft === publication?.submittedDraft) {
          storage.removeItem(draftKey);
        }
      } catch (error: unknown) {
        surveyLog.warn('[CreateQuestionsAndSurveys] Failed to clear saved survey draft:', error);
      }
    }
    if (!clearCurrentDraft) return;
    this._lastSavedUnfinishedSurveyJson = null;
    if (this._isMounted && this.state.draftSaveFailed) this.setState({ draftSaveFailed: false });
  };

  clearCopySuccessTimer = (stateKey: CreateSurveyCopySuccessStateKey): void => {
    const timeoutId = this._copySuccessResetTimers?.[stateKey];
    if (!timeoutId) return;
    clearTimeout(timeoutId);
    this._copySuccessResetTimers[stateKey] = null;
  };

  clearCopySuccessTimers: () => void = () => {
    CREATE_SURVEY_COPY_SUCCESS_KEYS.forEach((stateKey) => {
      const timeoutId = this._copySuccessResetTimers?.[stateKey];
      if (!timeoutId) return;
      clearTimeout(timeoutId);
      this._copySuccessResetTimers[stateKey] = null;
    });
  };

  setCopySuccessState = (stateKey: unknown, durationMs: unknown = 1500): void => {
    if (!isCreateSurveyCopySuccessStateKey(stateKey)) return;
    this.clearCopySuccessTimer(stateKey);
    if (!this._isMounted) return;
    this.setState(buildCreateSurveyCopySuccessPatch(stateKey, true));
    this._copySuccessResetTimers[stateKey] = setTimeout(
      () => {
        this._copySuccessResetTimers[stateKey] = null;
        if (!this._isMounted) return;
        this.setState(buildCreateSurveyCopySuccessPatch(stateKey, false));
      },
      Math.max(0, Number(durationMs) || 0),
    );
  };

  getSessionConfig = (props: CreateQuestionsAndSurveysProps = this.props): CreateSurveySessionConfigLike =>
    props.sessionConfig && typeof props.sessionConfig === 'object'
      ? (props.sessionConfig as CreateSurveySessionConfigLike)
      : EMPTY_SESSION_CONFIG;

  getResolvedSessionConfig = (props: CreateQuestionsAndSurveysProps = this.props): CreateSurveyResolvedSessionConfig =>
    resolveCreateSurveySessionConfig({
      propConfig: this.getSessionConfig(props),
      props,
    }) as CreateSurveyResolvedSessionConfig;

  resolveSessionChainId = (
    sessionConfigIn: unknown = null,
    props: CreateQuestionsAndSurveysProps = this.props,
  ): number | null => {
    const sessionConfig =
      sessionConfigIn && typeof sessionConfigIn === 'object'
        ? (sessionConfigIn as CreateSurveySessionConfigLike)
        : this.getResolvedSessionConfig(props);
    return resolveCreateSurveySessionChainId(sessionConfig, props);
  };

  resolveTargetNetwork = (
    sessionConfigIn: unknown = null,
    props: CreateQuestionsAndSurveysProps = this.props,
  ): CreateSurveyTargetNetwork => {
    const sessionConfig =
      sessionConfigIn && typeof sessionConfigIn === 'object'
        ? (sessionConfigIn as CreateSurveySessionConfigLike)
        : this.getResolvedSessionConfig(props);
    return resolveCreateSurveyTargetNetwork(sessionConfig, props) as CreateSurveyTargetNetwork;
  };

  resolveLockAudienceSessionName = (cfgIn: unknown = this.getResolvedSessionConfig()): string => {
    const cfg = cfgIn && typeof cfgIn === 'object' ? (cfgIn as CreateSurveySessionConfigLike) : {};
    const direct = normalizeGateText(cfg.sessionName || cfg.slug);
    if (direct) return direct;
    const activeSlug = normalizeGateText(this.getActiveSessionSlug());
    return activeSlug || 'session';
  };

  resolveGateOptions = (
    cfgIn: unknown = this.getResolvedSessionConfig(),
    { isStandaloneQuestion = this.state?.isStandaloneQuestion }: CreateSurveyGateOptionsArgs = {},
  ): CreateSurveyGateOptionsResult =>
    resolveCreateSurveyGateOptions({
      isStandaloneQuestion,
      sessionConfig: cfgIn,
      sessionLabel: this.resolveLockAudienceSessionName(cfgIn),
    }) as CreateSurveyGateOptionsResult;

  ensureResolvedSessionConfigForSubmit = async (
    sessionConfigIn: unknown = this.getResolvedSessionConfig(),
  ): Promise<CreateSurveyResolvedSessionConfig> => {
    const baseConfig = isPlainObject(sessionConfigIn) ? (sessionConfigIn as CreateSurveySessionConfigLike) : {};
    const slug = normalizeSessionSlug(baseConfig.slug || this.getActiveSessionSlug() || '');
    const mergedBase = {
      ...baseConfig,
      slug,
      contracts: mergeSessionContractMaps(baseConfig.contracts),
    } as CreateSurveyResolvedSessionConfig;
    if (claimsWorkerCanonicalAuthority(mergedBase)) return mergedBase;
    const surveysAddress = String(mergedBase?.contracts?.surveys?.address || '').trim();
    if (surveysAddress) return mergedBase;

    const registryChainId =
      Number(
        mergedBase?.__registry?.registryChainId ||
          mergedBase?.__registry?.chainId ||
          mergedBase?.networkChainId ||
          this.props.networkChainId ||
          this.props.network?.id ||
          this.props.network?.chainId ||
          0,
      ) || 0;
    if (!registryChainId) return mergedBase;

    try {
      const fetched = await sessionRegistryUtils.fetchSessionFromRegistry({
        chainId: registryChainId,
        slug,
        providerLike: this.props.provider,
        account: this.props.account,
        lit: getGlobalLitHooks(),
      });
      if (!isPlainObject(fetched)) return mergedBase;

      sessionRegistryUtils.upsertSessionRegistryCache({ config: fetched });
      return {
        ...fetched,
        ...mergedBase,
        slug,
        contracts: mergeSessionContractMaps(fetched.contracts, mergedBase.contracts),
        __registry: {
          ...(fetched.__registry || {}),
          ...(mergedBase.__registry || {}),
        },
        networkChainId: mergedBase.networkChainId || fetched.networkChainId || registryChainId || null,
      } as CreateSurveyResolvedSessionConfig;
    } catch (_) {
      return mergedBase;
    }
  };

  getActiveSessionSlug = (props: CreateQuestionsAndSurveysProps = this.props): string => {
    const sessionConfig = this.getSessionConfig(props);
    const hasSessionSlugAlias =
      Object.prototype.hasOwnProperty.call(props, 'activeSessionSlug') ||
      Object.prototype.hasOwnProperty.call(props, 'sessionSlug');

    if (hasSessionSlugAlias) {
      return resolveActiveSessionSlug({
        activeSessionSlug: props.activeSessionSlug,
        sessionSlug: props.sessionSlug,
      });
    }
    if (typeof sessionConfig.slug === 'string') {
      return normalizeSessionSlug(sessionConfig.slug);
    }
    return '';
  };

  resolveLitHooksForSubmit = (
    sessionConfig: unknown,
    chainIdFallback: unknown,
    props: CreateQuestionsAndSurveysProps = this.props,
  ): CreateSurveyLitHooks | null => {
    const inputSessionConfig = asPlainRecord(sessionConfig);
    const projection = resolveSessionCapabilityProjection(inputSessionConfig);
    const workerCanonicalBoundary = claimsWorkerCanonicalAuthority(inputSessionConfig);
    if (workerCanonicalBoundary && (!projection.profileValid || !projection.isWorkerCanonical)) return null;

    const scopedLitHooks =
      props.litHooks && typeof props.litHooks === 'object' ? (props.litHooks as CreateSurveyLitHooks) : null;
    if (scopedLitHooks && typeof scopedLitHooks.saveKey === 'function') return scopedLitHooks;

    if (!workerCanonicalBoundary) {
      const globalLitHooks = getGlobalLitHooks() as CreateSurveyLitHooks | null;
      if (globalLitHooks && typeof globalLitHooks.saveKey === 'function') return globalLitHooks;
    }
    const sessionSlug = normalizeSessionSlug(this.getActiveSessionSlug(props) || '');
    const resolvedLitSessionConfig = workerCanonicalBoundary
      ? inputSessionConfig
      : mergeCreateSurveySessionConfigWithRegistry({
          sessionConfig: inputSessionConfig,
          registryConfig: sessionSlug ? sessionRegistryStore.getSessionConfig(sessionSlug) : null,
          slug: sessionSlug,
        });
    const { chainId, litNetwork, litChain, accessControlConditions, userMaxPrice, chipotle } =
      resolveMainSiteLitSessionConfig({
        sessionConfig: resolvedLitSessionConfig,
        networkChainIdFallback: Number(chainIdFallback || 0) || null,
      });
    if (!chipotle) return null;
    return createLitHooks({
      providerLike: props.provider,
      account: props.account,
      chainId,
      litChain,
      litNetwork,
      userMaxPrice,
      accessControlConditions: accessControlConditions || undefined,
      chipotle: {
        ...chipotle,
        sessionSlug,
      },
    }) as CreateSurveyLitHooks | null;
  };

  buildAiRequestOptions = (props: CreateQuestionsAndSurveysProps = this.props): CreateSurveyAiRequestOptions => {
    const resolvedSessionConfig = this.getResolvedSessionConfig(props);
    const sessionSlug = this.getActiveSessionSlug(props);
    return {
      sessionSlug: sessionSlug || '',
      sessionConfig: resolvedSessionConfig,
      context: {
        account: props.account,
        providerLike: props.provider,
        chainId: this.resolveSessionChainId(resolvedSessionConfig, props),
      },
    };
  };

  refreshAIPromptModelLabel = async (props: CreateQuestionsAndSurveysProps = this.props): Promise<void> => {
    try {
      const options = this.buildAiRequestOptions(props);
      const aiCfg = await getEffectiveAiConfigForCreateSurvey({
        sessionSlug: options.sessionSlug,
        context: options.context,
        resolveSecrets: false,
      });
      if (!this._isMounted) return;
      this.setState(buildCreateSurveyAiPromptModelLabelPatch(formatAiPromptModelLabel(aiCfg)));
    } catch {
      if (!this._isMounted) return;
      this.setState(buildCreateSurveyAiPromptModelLabelPatch(tr('Configured model')));
    }
  };

  componentDidUpdate(prevProps: CreateQuestionsAndSurveysProps, prevState: CreateQuestionsAndSurveysState) {
    if (prevState.questions !== this.state.questions) this.props.onDraftQuestionsChange?.(this.state.questions);
    if (prevState.isSubmitting !== this.state.isSubmitting) this.props.onSubmittingChange?.(this.state.isSubmitting);
    this.props.onDraftEditedChange?.(createSurveyDraftContentKey(this.state) !== this._initialDraftContent);
    if (prevProps.account !== this.props.account) this.updateSurveyHash();
    const shouldAppendPreformedQuestions = this.props.interviewQuestionReview || this.props.appendPreformedQuestions;
    // Drafts that arrive while a submit publishes wait until it settles (or no longer applies here), so the
    // published draft stays as sent.
    const holding =
      this.state.isSubmitting && !!this._publication && this.isPublicationContextCurrent(this._publication);
    if (
      shouldAppendPreformedQuestions &&
      !holding &&
      (prevState.isSubmitting || prevProps.preformedQuestions !== this.props.preformedQuestions)
    ) {
      const added = (this.props.preformedQuestions || []).filter(
        (question) => !this._appendedPreformed.has(question.id || question.prompt),
      );
      added.forEach((question) => this._appendedPreformed.add(question.id || question.prompt));
      if (added.length) {
        // Append new suggestions without resetting edited prompts/tags or restoring removed questions.
        // If the user uploads a batch and then records more, keep the success links while removing
        // already-uploaded IDs from the editable draft list so the next submit only contains new drafts.
        this.setState((state) => {
          const uploadedQuestionIds = new Set(
            (state.uploadedQuestions || [])
              .map((entry) =>
                String(entry?.questionId || '')
                  .trim()
                  .toLowerCase(),
              )
              .filter(Boolean),
          );
          const baseQuestions = uploadedQuestionIds.size
            ? state.questions.filter((question) => !uploadedQuestionIds.has(String(question?.id || '').toLowerCase()))
            : state.questions;
          return {
            questions: [
              ...baseQuestions,
              ...added.map((question) => ({
                ...question,
                uiKey: question.uiKey || `preformed-${question.id || question.prompt}`,
                tags: normalizeTagList(question.tags),
                aiGeneratedTagsFromSource: normalizeTagList(question.tags),
                currentTagInputValue: '',
                isGeneratingTags: false,
              })),
            ],
          };
        });
      }
    }
    // Keep documentURLs synced from props if they change externally (e.g. AudioSurveyGenerator generation)
    if (prevProps.documentURLs !== this.props.documentURLs && Array.isArray(this.props.documentURLs)) {
      // If props update, we overwrite local state to match
      this.setState(buildCreateSurveyDocumentUrlsPatch(sanitizeDocumentUrls(this.props.documentURLs)), () => {
        this.updateSurveyHash();
        this.saveToLocalStorage();
      });
    }

    // Auto-focus to first newly added question if requested
    if (this.state.focusTargetUiKey) {
      const el = this._promptRefs[this.state.focusTargetUiKey];
      if (el) {
        // Simple focus
        el.focus();
        this.setState(buildCreateSurveyFocusTargetPatch());
      } else {
        // Fallback if ref isn't ready immediately
        setTimeout(() => {
          if (!this._isMounted) return;
          const focusTargetUiKey = this.state.focusTargetUiKey;
          if (!focusTargetUiKey) return;
          const el2 = this._promptRefs[focusTargetUiKey];
          if (el2) {
            el2.focus();
            this.setState(buildCreateSurveyFocusTargetPatch());
          }
        }, 50);
      }
    }

    // Re-evaluate the need to switch network on relevant session changes
    if (
      prevProps.provider !== this.props.provider ||
      prevProps.loginComplete !== this.props.loginComplete ||
      (prevProps.network && this.props.network && prevProps.network.id !== this.props.network.id)
    ) {
      this.updateNeedsNetworkSwitch();
    }

    const prevSessionSlug = this.getActiveSessionSlug(prevProps);
    const nextSessionSlug = this.getActiveSessionSlug(this.props);
    const sessionSlugChanged = prevSessionSlug !== nextSessionSlug;
    const prevSessionConfig = this.getSessionConfig(prevProps);
    const nextSessionConfig = this.getSessionConfig(this.props);
    const sessionConfigChanged = prevSessionConfig !== nextSessionConfig;
    if (sessionSlugChanged || sessionConfigChanged) {
      this.updateNeedsNetworkSwitch();
    }

    if (sessionSlugChanged) {
      this.setState(
        (prev: CreateQuestionsAndSurveysState) => ({
          surveyLockGateIds: [],
          openLockKey: '',
          questions: (Array.isArray(prev.questions) ? prev.questions : []).map(
            (q: CreateQuestionsAndSurveysQuestion) => ({
              ...(q || {}),
              lockGateIds: prev.isStandaloneQuestion ? [] : null,
            }),
          ),
        }),
        this.saveToLocalStorage,
      );
    } else if (sessionConfigChanged) {
      // Close any open popovers; gate IDs are validated at use-time.
      this.setState(buildCreateSurveyOpenLockKeyPatch());
    }

    if (
      this.state.showAIPrompt &&
      (sessionSlugChanged ||
        sessionConfigChanged ||
        prevProps.account !== this.props.account ||
        prevProps.provider !== this.props.provider ||
        prevProps.network?.id !== this.props.network?.id)
    ) {
      this.refreshAIPromptModelLabel();
    }
  }

  loadBookmarksIntoState: () => void = () => {
    try {
      const slug = this.getActiveSessionSlug() || '';
      const parsed = readManagedCacheSnapshot('bookmarksCache', slug) || { surveys: [], questions: [] };
      this.setState(
        buildCreateSurveyBookmarkSetsPatch({
          surveys: parsed.surveys,
          questions: parsed.questions,
        }),
      );
    } catch {
      this.setState(buildCreateSurveyBookmarkSetsPatch());
    }
  };

  loadFromLocalStorage: () => boolean = () => {
    const storage = getCreateSurveyDraftStorage();
    if (!storage) return false;
    const activeSessionSlug = normalizeSessionSlug(this.getActiveSessionSlug() || '');
    const draftKey = buildCreateSurveyDraftStorageKey(activeSessionSlug);
    let savedSurvey: string | null = null;
    try {
      savedSurvey = storage.getItem(draftKey);
    } catch (error: unknown) {
      surveyLog.warn('[CreateQuestionsAndSurveys] Failed to read saved survey draft:', error);
      return false;
    }
    if (savedSurvey) {
      try {
        const parsedSurvey = JSON.parse(savedSurvey);
        const draftSessionSlug = normalizeSessionSlug(String(parsedSurvey?._sessionSlug || ''));
        if (activeSessionSlug && draftSessionSlug && draftSessionSlug !== activeSessionSlug) {
          surveyLog.warn('[CreateQuestionsAndSurveys] Ignoring saved survey draft for another session.', {
            activeSessionSlug,
            draftSessionSlug,
          });
          return false;
        }
        if (!activeSessionSlug && draftSessionSlug) {
          surveyLog.warn('[CreateQuestionsAndSurveys] Ignoring session-scoped survey draft outside a session.', {
            draftSessionSlug,
          });
          return false;
        }
        delete parsedSurvey._sessionSlug;
        delete parsedSurvey.draftSaveFailed;
        const autoPopulateState =
          typeof parsedSurvey.autoPopulateAiTags === 'boolean' ? parsedSurvey.autoPopulateAiTags : true;

        // Drop legacy encryption toggles from older drafts.
        delete parsedSurvey.encryptSurvey;
        delete parsedSurvey.encryptQuestions;
        delete parsedSurvey.encryptQuestionTags;
        delete parsedSurvey.encryptDocUrls;
        delete parsedSurvey.encryptionGateSBTs;
        delete parsedSurvey.encryptionGateMode;

        if (parsedSurvey.questions && Array.isArray(parsedSurvey.questions)) {
          const isStandalone = !!parsedSurvey.isStandaloneQuestion;

          parsedSurvey.questions = parsedSurvey.questions.map((q: CreateQuestionsAndSurveysQuestion, index: number) => {
            const aiTags = normalizeTagList(q.aiGeneratedTagsFromSource);
            const singleSelect = resolveQuestionSingleSelect(q);
            let currentTags = normalizeTagList(q.tags);
            if (autoPopulateState) {
              const currentSet = new Set<string>(currentTags);
              const missingFromSource = aiTags.filter((tag: string) => !currentSet.has(tag));
              currentTags = [...currentTags, ...missingFromSource];
            }
            return {
              ...q,
              id: q.id || this.generateQuestionId(q.type, q.prompt, q.options, singleSelect, q.voiceCredits),
              uiKey: q.uiKey || `loaded-${index}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
              tags: currentTags,
              aiGeneratedTagsFromSource: aiTags,
              options: normalizeAuthoringQuestionOptions(q.type, q.options),
              singleSelect,
              currentTagInputValue: q.currentTagInputValue || '',
              isGeneratingTags: false,
              lockGateIds: isStandalone
                ? normalizeGateIds(q.lockGateIds)
                : Object.prototype.hasOwnProperty.call(q || {}, 'lockGateIds')
                  ? q.lockGateIds === null
                    ? null
                    : normalizeGateIds(q.lockGateIds)
                  : null,
              lockGateIdsTouched: !!q.lockGateIdsTouched,
            };
          });
        }

        // Ensure clean UI state (do not restore progress indicators or success states)
        delete parsedSurvey.isSubmitting;
        delete parsedSurvey.progress;
        delete parsedSurvey.showSubmitSteps;
        delete parsedSurvey.submitStep;
        delete parsedSurvey.submissionError;
        delete parsedSurvey.surveyAddedSuccessfully;
        delete parsedSurvey.questionsAddedSuccessfully;

        parsedSurvey.autoPopulateAiTags = autoPopulateState;
        parsedSurvey.documentURLs = sanitizeDocumentUrls(parsedSurvey.documentURLs || this.state.documentURLs);
        // Don't force overwrite input buffer with list content
        parsedSurvey.docURLInput = '';
        parsedSurvey.docURLError = '';
        parsedSurvey.formValidationError = '';

        parsedSurvey.openLockKey = '';
        parsedSurvey.surveyLockGateIds = normalizeGateIds(parsedSurvey.surveyLockGateIds);

        this._lastSavedUnfinishedSurveyJson = savedSurvey;
        this.setState(parsedSurvey, () => {
          this.updateSurveyHash();
        });
        return true;
      } catch (error: unknown) {
        surveyLog.error('[CreateQuestionsAndSurveys] Error parsing saved survey from localStorage:', error);
        try {
          storage.removeItem(draftKey);
        } catch (_) {}
        this._lastSavedUnfinishedSurveyJson = null;
      }
    }
    return false;
  };

  queueSaveToLocalStorage = (delayMs: unknown = CREATE_SURVEY_DRAFT_SAVE_DEBOUNCE_MS): void => {
    if (this._draftSaveTimer) {
      clearTimeout(this._draftSaveTimer);
      this._draftSaveTimer = null;
    }
    this._draftSaveTimer = setTimeout(
      () => {
        this._draftSaveTimer = null;
        this.saveToLocalStorage({ immediate: true });
      },
      Math.max(0, Number(delayMs) || 0),
    );
  };

  serializeUnfinishedSurveyDraft = (): string => {
    const sessionSlug = normalizeSessionSlug(this.getActiveSessionSlug() || '');
    const stateToSave: Partial<CreateQuestionsAndSurveysState> & { _sessionSlug?: string } = { ...this.state };
    if (sessionSlug) {
      stateToSave._sessionSlug = sessionSlug;
    } else {
      delete stateToSave._sessionSlug;
    }
    if (stateToSave.questions && Array.isArray(stateToSave.questions)) {
      stateToSave.questions = stateToSave.questions.map((question) => {
        const { uiKey, aiGeneratedTagsFromSource, isGeneratingTags, ...restOfQuestion } = question;
        return restOfQuestion;
      });
    }
    // Clean up submission state so it doesn't persist on reload
    delete stateToSave.lastSubmittedSurveyId;
    delete stateToSave.lastSubmittedSurveyArweaveTxId;
    delete stateToSave.cacheLoaded;
    delete stateToSave.isSubmitting;
    delete stateToSave.progress;
    delete stateToSave.showSubmitSteps;
    delete stateToSave.submitStep;
    delete stateToSave.submissionError;
    delete stateToSave.docURLError;
    delete stateToSave.formValidationError;
    delete stateToSave.surveyAddedSuccessfully;
    delete stateToSave.questionsAddedSuccessfully;
    // Uploaded prompts, including locked ones, stay out of browser storage.
    delete stateToSave.uploadedQuestionPrompts;

    delete stateToSave.draftSaveFailed;
    return JSON.stringify(stateToSave);
  };

  // Whether leaving now would lose drafts: a list kept elsewhere would come back with its uploading drafts still
  // in it, and a draft whose save failed is only on this page.
  holdsUnsavedDrafts = (): boolean => {
    // Both an app link and a browser unload must decide before React renders a failed-save notice.
    if (this._draftSaveTimer && !this.flushDraftToLocalStorage()) return true;
    return (
      (this.state.isSubmitting && !!this.props.onDraftQuestionsChange) ||
      (this.state.draftSaveFailed && this.serializeUnfinishedSurveyDraft() !== this._lastSavedUnfinishedSurveyJson)
    );
  };

  handleDraftBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (!this.holdsUnsavedDrafts()) return;
    event.preventDefault();
    event.returnValue = '';
  };

  copyUnfinishedSurveyDraft = async (): Promise<void> => {
    const serializedDraft = this.serializeUnfinishedSurveyDraft();
    if (await copyText(serializedDraft)) {
      notify.success(tr('Draft copied to clipboard'));
      return;
    }
    let url: string | null = null;
    const anchor = document.createElement('a');
    try {
      url = URL.createObjectURL(new Blob([serializedDraft], { type: 'application/json' }));
      anchor.href = url;
      anchor.download = 'context-engine-draft.json';
      document.body.appendChild(anchor);
      anchor.click();
      notify.success(tr("Copying isn't allowed here, so the draft is downloading instead."));
    } catch (_) {
      notify.warn(tr('Draft could not be copied or downloaded.'));
    } finally {
      anchor.remove();
      const downloadUrl = url;
      if (downloadUrl) setTimeout(() => URL.revokeObjectURL(downloadUrl), 0);
    }
  };

  // Copies text for a tap. Where copying is refused, text the page shows is selected to copy by hand: `selected`
  // is the notice then, `refused` the notice when nothing is shown.
  copyWithNotice = (
    text: string,
    notices: { refused: string; selected?: string },
    shown: Element | null,
    onCopied?: () => void,
  ): void => {
    void copyText(text).then((copied) => {
      if (copied) {
        notify.success(tr('Copied to clipboard'));
        onCopied?.();
      } else if (shown && notices.selected) {
        selectText(shown);
        notify.error(notices.selected);
      } else notify.error(notices.refused);
    });
  };

  saveToLocalStorage = (options: CreateSurveyDraftSaveOptions = {}): void => {
    if (options?.immediate === true) this.flushDraftToLocalStorage(options.overwrite === true);
    else this.queueSaveToLocalStorage();
  };

  flushDraftToLocalStorage = (overwrite = false): boolean => {
    if (this._draftSaveTimer) {
      clearTimeout(this._draftSaveTimer);
      this._draftSaveTimer = null;
    }
    if (this.props.preformedQuestions?.length) return true;
    try {
      const storage = getCreateSurveyDraftStorage();
      // i18n-ignore: caught below and only logged
      if (!storage) throw new Error('Draft storage is unavailable');
      const serializedDraft = this.serializeUnfinishedSurveyDraft();
      if (serializedDraft === this._lastSavedUnfinishedSurveyJson && !this.state.draftSaveFailed) return true;
      const draftKey = buildCreateSurveyDraftStorageKey(this.getActiveSessionSlug());
      const stored = storage.getItem(draftKey);
      if (
        !overwrite &&
        stored !== null &&
        stored !== this._lastSavedUnfinishedSurveyJson &&
        stored !== serializedDraft
      ) {
        // i18n-ignore: the existing failed-save notice offers a local copy
        throw new Error('A different editor saved another draft.');
      }
      storage.setItem(draftKey, serializedDraft);
      this._lastSavedUnfinishedSurveyJson = serializedDraft;
      if (this._isMounted && this.state.draftSaveFailed) this.setState({ draftSaveFailed: false });
      return true;
    } catch (error: unknown) {
      if (this._isMounted && !this.state.draftSaveFailed) this.setState({ draftSaveFailed: true });
      surveyLog.warn('[CreateQuestionsAndSurveys] Failed to save survey draft:', error);
      return false;
    }
  };

  // keptId: the draft's own id. A session with random IDs keeps it through every edit and gives a new
  // draft a new one; every other session derives the id from the content, as before.
  generateQuestionId = (
    type: unknown,
    prompt: unknown,
    options: unknown = [],
    singleSelect: unknown = false,
    voiceCredits: unknown = 99,
    keptId: unknown = '',
  ): string => {
    const sessionConfig = this.getSessionConfig();
    if (usesRandomQuestionIds(sessionConfig)) return questionIdFor(sessionConfig, { id: keptId });
    return generateSharedQuestionId(
      type,
      prompt,
      Array.isArray(options) ? options : [],
      singleSelect === true,
      Number(voiceCredits),
    );
  };

  // What makes two drafts the same question: their id, or with random IDs what they say.
  sameQuestionKey = (question: unknown): unknown =>
    usesRandomQuestionIds(this.getSessionConfig())
      ? questionContentHash(question as Record<string, unknown>)
      : (question as { id?: unknown }).id;

  handleTitleChange = (event: CreateSurveyInputValueEvent): void => {
    this.setState(buildCreateSurveyTitleChangePatch(event.target.value), () => {
      this.updateSurveyHash();
      this.saveToLocalStorage();
    });
  };

  handleDocURLInputChange = (e: CreateSurveyInputValueEvent): void => {
    this.setState(buildCreateSurveyDocUrlInputPatch(e.target.value));
  };

  addDocumentURL: () => void = () => {
    const { docURLInput, documentURLs } = this.state;
    const trimmed = String(docURLInput || '').trim();
    if (!trimmed) return;
    const normalizedUrl = sanitizeDocumentUrls([trimmed])[0] || '';
    if (!normalizedUrl) {
      this.setState(buildCreateSurveyDocUrlErrorPatch(DOCUMENT_URL_ERROR_TEXT));
      return;
    }
    const safeDocumentUrls = sanitizeDocumentUrls(documentURLs);

    // Prevent duplicates
    if (safeDocumentUrls.some((url) => url.toLowerCase() === normalizedUrl.toLowerCase())) {
      this.setState(buildCreateSurveyDocUrlClearPatch());
      return;
    }

    this.setState(
      {
        documentURLs: [...safeDocumentUrls, normalizedUrl],
        docURLInput: '',
        docURLError: '',
      },
      () => {
        this.updateSurveyHash();
        this.saveToLocalStorage();
      },
    );
  };

  handleDocUrlKeyDown = (e: CreateSurveyTagInputKeyEvent): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      this.addDocumentURL();
    }
  };

  appendQuestionOfType = (type: string): void => {
    const requestedType = String(type || '');
    if (!requestedType || requestedType === 'Question Type') return;

    this.setState(
      (prevState: CreateQuestionsAndSurveysState) => {
        const questions = Array.isArray(prevState.questions) ? prevState.questions : [];
        const newQuestionDraft = buildCreateSurveyNewQuestionDraft({
          addingQuestionType: requestedType,
          generateQuestionId: this.generateQuestionId,
          isStandaloneQuestion: prevState.isStandaloneQuestion,
          questionCount: questions.length,
        });
        if (!newQuestionDraft) return null;

        return {
          questions: [...questions, newQuestionDraft.question],
          // i18n-ignore: sentinel compared as "no type chosen", never shown
          addingQuestionType: 'Question Type',
          focusTargetUiKey: newQuestionDraft.uiKey, // Set focus target instead of scroll
        };
      },
      () => {
        this.updateSurveyHash();
        this.saveToLocalStorage();
      },
    );
  };

  quickAdd = (type: string): void => {
    this.appendQuestionOfType(type);
  };

  addQuestion: () => void = () => {
    this.appendQuestionOfType(this.state.addingQuestionType);
  };

  handleQuestionChange = (index: number, key: string, value: unknown): void => {
    invalidateQuestionTagRequest(this, index);
    const updatedQuestions = buildCreateSurveyQuestionFieldUpdateList({
      generateQuestionId: this.generateQuestionId,
      key,
      questionIndex: index,
      questions: this.state.questions,
      value,
    });
    this.setState(buildCreateSurveyQuestionListValidationPatch(updatedQuestions), () => {
      this.updateSurveyHash();
      this.saveToLocalStorage();
    });
  };

  handleOptionChange = (qIdx: number, optIdx: number, val: unknown): void => {
    invalidateQuestionTagRequest(this, qIdx);
    const updatedQuestions = buildCreateSurveyQuestionOptionList({
      generateQuestionId: this.generateQuestionId,
      operation: 'change',
      optionIndex: optIdx,
      questionIndex: qIdx,
      questions: this.state.questions,
      value: val,
    });
    this.setState(buildCreateSurveyQuestionListPatch(updatedQuestions), this.saveToLocalStorage);
  };

  addOption = (questionIndex: number): void => {
    invalidateQuestionTagRequest(this, questionIndex);
    const updatedQuestions = buildCreateSurveyQuestionOptionList({
      generateQuestionId: this.generateQuestionId,
      operation: 'add',
      questionIndex,
      questions: this.state.questions,
    });
    this.setState(buildCreateSurveyQuestionListPatch(updatedQuestions), this.saveToLocalStorage);
  };

  removeOption = (questionIndex: number, optionIndex: number): void => {
    invalidateQuestionTagRequest(this, questionIndex);
    const updatedQuestions = buildCreateSurveyQuestionOptionList({
      generateQuestionId: this.generateQuestionId,
      operation: 'remove',
      optionIndex,
      questionIndex,
      questions: this.state.questions,
    });
    this.setState(buildCreateSurveyQuestionListPatch(updatedQuestions), this.saveToLocalStorage);
  };

  removeQuestion = (index: number): void => {
    invalidateQuestionTagRequest(this, index);
    const updated = this.state.questions.filter((_, i) => i !== index);
    this.setState(buildCreateSurveyQuestionListPatch(updated), () => {
      this.updateSurveyHash();
      this.saveToLocalStorage();
    });
  };

  // A bookmark follows what this page shows; saving applies it to the latest saved
  // bookmarks, so bookmarks made in another tab are kept.
  saveBookmarkChange = (list: BookmarkList, id: string, bookmarked: boolean): void => {
    void updateCacheAtomic<Record<string, unknown>>('bookmarksCache', this.getActiveSessionSlug() || '', (saved) =>
      applyBookmarkChange(saved, list, id, bookmarked),
    ).catch((e: unknown) => {
      surveyLog.warn('CreateQuestionsAndSurveys: fallback', e);
    });
  };

  bookmarkQuestion = (questionId: unknown): void => {
    const idL = String(questionId).toLowerCase();
    const set = new Set<string>(this.state.bookmarkedQuestionsSet);
    const bookmarked = !set.has(idL);
    if (bookmarked) set.add(idL);
    else set.delete(idL);
    this.saveBookmarkChange('questions', idL, bookmarked);
    this.setState(buildCreateSurveyBookmarkedQuestionsSetPatch(set));
  };

  bookmarkSurvey = (surveyId: unknown): void => {
    const idL = String(surveyId).toLowerCase();
    const set = new Set<string>(this.state.bookmarkedSurveysSet);
    const bookmarked = !set.has(idL);
    if (bookmarked) set.add(idL);
    else set.delete(idL);
    this.saveBookmarkChange('surveys', idL, bookmarked);
    this.setState(buildCreateSurveyBookmarkedSurveysSetPatch(set));
  };

  computeSurveyHash = (): string => {
    const { title, isStandaloneQuestion, documentURLs } = this.state;
    const projection = resolveSessionCapabilityProjection(this.getResolvedSessionConfig());
    return buildCreateSurveyHashValue({
      // Session Workers let only an id's first author reuse it, so new Worker
      // survey ids include the author. Registry ids stay content hashes.
      author: projection.profileValid && projection.isWorkerCanonical ? this.props.account : '',
      digest: createSurveySha256,
      documentURLs,
      isStandaloneQuestion,
      title,
    });
  };

  updateSurveyHash: () => void = () => {
    this.setState(buildCreateSurveyHashPatch(this.computeSurveyHash()));
  };

  toggleStandaloneQuestion: () => void = () => {
    this.setState(
      (prev: CreateQuestionsAndSurveysState) => buildCreateSurveyStandaloneToggleState(prev),
      () => {
        this.updateSurveyHash();
        this.saveToLocalStorage();
      },
    );
  };

  toggleAutoTool: () => void = () => {
    this.setState(buildCreateSurveyAutoToolTogglePatch(this.state));
  };

  handleAssociatedSurveyIdChange: (index: number, val: unknown) => void = (index, val) => {
    const updated = buildCreateSurveyQuestionFieldUpdateList({
      generateQuestionId: this.generateQuestionId,
      key: 'associatedSurveyId',
      questionIndex: index,
      questions: this.state.questions,
      value: val,
    });
    this.setState(buildCreateSurveyQuestionListPatch(updated), this.saveToLocalStorage);
  };

  removeDuplicateQuestions: (questions: Iterable<unknown>) => unknown[] = (questions) => {
    return removeDuplicateCreateSurveyQuestions(questions, this.sameQuestionKey);
  };

  resolveManagedCacheSeedTargets = (): CreateQuestionsManagedCacheSeedTargets =>
    resolveCreateQuestionsManagedCacheSeedTargets({
      activeSessionSlug: this.props.activeSessionSlug,
      currentSessionSlug: this.getActiveSessionSlug(),
      network: this.props.network,
      networkChainId: this.props.networkChainId,
      resolveSessionChainId: (cfg) => this.resolveSessionChainId(cfg),
      routePathname: typeof window !== 'undefined' ? window.location?.pathname : '',
      sessionConfig: this.getSessionConfig(),
      sessionSlug: this.props.sessionSlug,
    });

  resolveManagedWorkerCacheIdentity = (target: CreateQuestionsManagedCacheSeedTargets) =>
    resolveCreateQuestionsManagedWorkerCacheIdentity({ sessionConfig: this.getSessionConfig(), target });

  seedUploadedQuestionsCache: SeedUploadedQuestionsCache = async ({
    questionDataArray = [],
    uploadedQuestions = [],
    sourceQuestions = [],
    publication,
  } = {}) => {
    try {
      const cacheTarget = publication?.cacheTarget || this.resolveManagedCacheSeedTargets();
      const { primarySlug, primaryNetId } = cacheTarget;
      const workerCacheIdentity = publication
        ? publication.workerCacheIdentity
        : this.resolveManagedWorkerCacheIdentity(cacheTarget);
      if (primaryNetId === 'worker' && !workerCacheIdentity) return false;

      const uploadedRows: CreateQuestionsCacheQuestionRow[] = Array.isArray(uploadedQuestions)
        ? (uploadedQuestions as CreateQuestionsCacheQuestionRow[])
        : [];
      const uploadedById = new Map<string, CreateQuestionsCacheQuestionRow>();
      uploadedRows.forEach((row) => {
        const qid = String(row?.questionId || row?.id || '')
          .trim()
          .toLowerCase();
        if (!qid) return;
        uploadedById.set(qid, row);
      });

      const normalizedRows = (
        Array.isArray(questionDataArray) ? (questionDataArray as CreateQuestionsCacheQuestionRow[]) : []
      )
        .map((row, idx): CreateQuestionsSeededQuestionRow | null => {
          const uploadedByIndex = uploadedRows[idx] || null;
          const fallbackQid = String(row?.id || '')
            .trim()
            .toLowerCase();
          const uploadedQid = String(uploadedByIndex?.questionId || uploadedByIndex?.id || '')
            .trim()
            .toLowerCase();
          const qid = uploadedQid || fallbackQid;
          if (!qid) return null;
          const uploaded = uploadedById.get(qid) || uploadedByIndex || null;
          const compatible = attachStorageRefCompatibilityFields({
            ...row,
            ...(uploaded || {}),
            id: qid,
          });
          return compatible as CreateQuestionsSeededQuestionRow;
        })
        .filter((row): row is CreateQuestionsSeededQuestionRow => !!row);
      // Another author already published these exact questions. Never seed this
      // author's lock, tags, or creator onto them; hydration reads theirs.
      const alreadyPublishedIds = new Set(
        uploadedRows
          .filter((row) => row?.alreadyPublished === true)
          .map((row) =>
            String(row?.questionId || row?.id || '')
              .trim()
              .toLowerCase(),
          ),
      );
      const seededRows = normalizedRows.filter((row) => !alreadyPublishedIds.has(row.id));
      if (!seededRows.length) return false;

      const sourceRows: CreateQuestionsCacheQuestionRow[] = Array.isArray(sourceQuestions)
        ? (sourceQuestions as CreateQuestionsCacheQuestionRow[])
        : [];
      // The author's own text, shown to the author and locked for other readers.
      const author = publication ? publication.account : this.props.account;
      const recentRows = normalizedRows.map((row, idx): CreateQuestionsSeededQuestionRow => {
        const source = sourceRows[idx] || null;
        const promptMasked = String(row?.prompt || '').trim() === '[encrypted]';
        const sourcePrompt = source?.prompt == null ? '' : String(source.prompt);
        const sourceType = String(source?.type || row?.type || '')
          .trim()
          .toLowerCase();
        const sourceOptions = Array.isArray(source?.options) ? source.options : [];
        const sourceTags = Array.isArray(source?.tags) ? source.tags : [];
        const hasEncryptedOptions = !!row?.optionsEncrypted;
        const hasEncryptedTags = !!row?.tagsEncrypted;
        const shouldHydrateOptions =
          ['multichoice', 'quadratic'].includes(sourceType) && hasEncryptedOptions && sourceOptions.length > 0;
        const shouldHydrateTags = hasEncryptedTags && sourceTags.length > 0;
        return stampDecryptedQuestion(
          {
            ...row,
            id: row.id,
            ...(promptMasked && sourcePrompt ? { prompt: sourcePrompt, promptDecrypted: true } : {}),
            ...(shouldHydrateOptions ? { options: sourceOptions, optionsDecrypted: true } : {}),
            ...(shouldHydrateTags ? { tags: sourceTags, tagsDecrypted: true } : {}),
          },
          author,
        );
      });

      try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
          const now = Date.now();
          const raw = window.sessionStorage.getItem(RECENT_QUESTION_PAYLOADS_KEY);
          const parsed: unknown = raw ? JSON.parse(raw) : {};
          const nextRecent: Record<string, CreateQuestionsCacheQuestionRow> =
            parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? { ...(parsed as Record<string, CreateQuestionsCacheQuestionRow>) }
              : {};

          Object.keys(nextRecent).forEach((key) => {
            const entry = nextRecent[key];
            const ts = Number(entry?.savedAtMs || 0);
            if (!ts || now - ts > RECENT_QUESTION_PAYLOADS_TTL_MS) {
              delete nextRecent[key];
            }
          });

          recentRows.forEach((row) => {
            if (alreadyPublishedIds.has(row.id)) return;
            nextRecent[recentQuestionPayloadKey(primarySlug, row.id)] = {
              ...row,
              id: row.id,
              savedAtMs: now,
            };
          });

          const sortedKeys = Object.keys(nextRecent).sort(
            (a, b) => Number(nextRecent[b]?.savedAtMs || 0) - Number(nextRecent[a]?.savedAtMs || 0),
          );
          sortedKeys.slice(RECENT_QUESTION_PAYLOADS_LIMIT).forEach((key) => {
            delete nextRecent[key];
          });

          window.sessionStorage.setItem(RECENT_QUESTION_PAYLOADS_KEY, JSON.stringify(nextRecent));
        }
      } catch (e) {
        surveyLog.warn('CreateQuestionsAndSurveys: fallback', e);
      }

      // Keep cache write-through scoped to the primary authoring namespace.
      // Only use the general bucket when authoring is actually general.
      if (!primaryNetId) return false;

      const existing = readManagedCacheSnapshot('questionsCache', primarySlug);
      const next: ManagedCacheSnapshot = isObjectLikeRecord(existing) ? { ...existing } : {};
      const existingNetBucket = next[primaryNetId];
      const canReuseNetBucket =
        !workerCacheIdentity || workerCanonicalCacheIdentityMatches(existingNetBucket, workerCacheIdentity);
      const netBucket: ManagedCacheBucket =
        canReuseNetBucket && isObjectLikeRecord(existingNetBucket) ? { ...(existingNetBucket as UnknownRecord) } : {};
      const questions: ManagedResourceMap = isObjectLikeRecord(netBucket.questions) ? { ...netBucket.questions } : {};

      seededRows.forEach((row) => {
        questions[row.id] = { ...((questions[row.id] as UnknownRecord) || {}), ...row };
      });
      // A seeded row is a local copy. Drop its Worker version ref so the next
      // hydration rereads the canonical blob instead of skipping it as cached.
      const workerQuestionMetadataRefs = isObjectLikeRecord(netBucket.workerQuestionMetadataRefs)
        ? { ...(netBucket.workerQuestionMetadataRefs as UnknownRecord) }
        : null;
      seededRows.forEach((row) => {
        if (workerQuestionMetadataRefs) delete workerQuestionMetadataRefs[row.id];
      });

      const nextNetBucket: ManagedCacheBucket = {
        ...netBucket,
        ...(workerQuestionMetadataRefs ? { workerQuestionMetadataRefs } : {}),
        questionsLatestBlock: Number(netBucket.questionsLatestBlock || 0) || 0,
        questions,
        questionResponses:
          netBucket.questionResponses && typeof netBucket.questionResponses === 'object'
            ? netBucket.questionResponses
            : {},
        questionResponsesMeta:
          netBucket.questionResponsesMeta && typeof netBucket.questionResponsesMeta === 'object'
            ? netBucket.questionResponsesMeta
            : {},
        questionResponsesLatestBlock: Number(netBucket.questionResponsesLatestBlock || 0) || 0,
      };
      next[primaryNetId] = workerCacheIdentity
        ? withWorkerCanonicalCacheIdentity(nextNetBucket, workerCacheIdentity)
        : nextNetBucket;

      // Best-effort write-through: failures here must not fail successful on-chain submits.
      try {
        if (workerCacheIdentity && !publication) {
          const currentIdentity = this.resolveManagedWorkerCacheIdentity(cacheTarget);
          if (!currentIdentity || currentIdentity.key !== workerCacheIdentity.key) return false;
        }
        await writeCreateSurveyCacheOptimistic('questionsCache', primarySlug, next);
      } catch (error: unknown) {
        surveyLog.warn('[CreateQuestionsAndSurveys] Failed to seed questions cache write-through', {
          slug: primarySlug,
          error: getErrorMessage(error, String(error)),
        });
        return false;
      }

      return true;
    } catch (error: unknown) {
      surveyLog.warn('[CreateQuestionsAndSurveys] Failed to seed uploaded questions cache', {
        error: getErrorMessage(error, String(error)),
      });
      return false;
    }
  };

  seedSubmittedSurveyCache = async ({
    surveyData = null,
    surveyId = '',
    sourceTitle = '',
    sourceDocumentUrls = [],
    publication,
  }: CreateSurveySubmittedSurveyCacheArgs = {}): Promise<boolean> => {
    try {
      const surveyRecord = isObjectLikeRecord(surveyData) ? surveyData : {};
      const sid = String(surveyId || surveyRecord.surveyID || surveyRecord.id || '')
        .trim()
        .toLowerCase();
      if (!sid) return false;

      const cacheTarget = publication?.cacheTarget || this.resolveManagedCacheSeedTargets();
      const { primarySlug, primaryNetId } = cacheTarget;
      if (!primaryNetId) return false;
      const workerCacheIdentity = publication
        ? publication.workerCacheIdentity
        : this.resolveManagedWorkerCacheIdentity(cacheTarget);
      if (primaryNetId === 'worker' && !workerCacheIdentity) return false;

      const normalizedDocs = sanitizeDocumentUrls(Array.isArray(sourceDocumentUrls) ? sourceDocumentUrls : []);
      const nextSurvey: UnknownRecord = {
        ...surveyRecord,
        surveyID: sid,
        id: sid,
        questionIDs: Array.isArray(surveyRecord.questionIDs) ? surveyRecord.questionIDs : [],
        creator: surveyRecord.creator || (publication ? publication.account : this.props.account) || '',
      };

      if (String(nextSurvey.title || '').trim() === '[encrypted]' && String(sourceTitle || '').trim()) {
        nextSurvey.title = String(sourceTitle || '').trim();
        nextSurvey.titleDecrypted = true;
      }
      if (
        Array.isArray(nextSurvey.documentURLs) &&
        nextSurvey.documentURLs.length === 0 &&
        normalizedDocs.length > 0 &&
        nextSurvey.documentURLsEncrypted
      ) {
        nextSurvey.documentURLs = normalizedDocs;
        nextSurvey.documentURLsDecrypted = true;
      }

      const existing = readManagedCacheSnapshot('surveysCache', primarySlug);
      let next: ManagedCacheSnapshot = isObjectLikeRecord(existing) ? { ...existing } : {};
      if (workerCacheIdentity && !workerCanonicalCacheIdentityMatches(next[primaryNetId], workerCacheIdentity)) {
        next[primaryNetId] = {};
      }
      next = ensureManagedSurveysNet(next, primaryNetId);
      const netBucket = next[primaryNetId] as ManagedCacheBucket;
      const surveys = netBucket.surveys as ManagedResourceMap;
      surveys[sid] = {
        ...(surveys[sid] || {}),
        // The author's own title and links, shown to the author and locked for other readers.
        ...stampDecryptedSurvey(nextSurvey, publication ? publication.account : this.props.account),
        sessionSlug: nextSurvey.sessionSlug || primarySlug,
        slug: nextSurvey.slug || nextSurvey.sessionSlug || primarySlug,
      };
      if (netBucket.pendingSurveyMetadata?.[sid]) {
        delete netBucket.pendingSurveyMetadata[sid];
      }
      if (workerCacheIdentity) {
        next[primaryNetId] = withWorkerCanonicalCacheIdentity(netBucket, workerCacheIdentity);
      }

      try {
        if (workerCacheIdentity && !publication) {
          const currentIdentity = this.resolveManagedWorkerCacheIdentity(cacheTarget);
          if (!currentIdentity || currentIdentity.key !== workerCacheIdentity.key) return false;
        }
        await writeCreateSurveyCacheOptimistic('surveysCache', primarySlug, next);
      } catch (error: unknown) {
        surveyLog.warn('[CreateQuestionsAndSurveys] Failed to seed surveys cache write-through', {
          slug: primarySlug,
          error: getErrorMessage(error, String(error)),
        });
        return false;
      }

      return true;
    } catch (error: unknown) {
      surveyLog.warn('[CreateQuestionsAndSurveys] Failed to seed submitted survey cache', {
        error: getErrorMessage(error, String(error)),
      });
      return false;
    }
  };

  clearCacheWatch: () => void = () => {
    if (this._cacheWatchTimer) {
      clearInterval(this._cacheWatchTimer);
      this._cacheWatchTimer = null;
    }
    if (typeof this._cacheWatchUnsubscribe === 'function') {
      try {
        this._cacheWatchUnsubscribe();
      } catch (e: unknown) {
        surveyLog.warn('CreateQuestionsAndSurveys: cleanup', e);
      }
      this._cacheWatchUnsubscribe = null;
    }
    if (this._cacheWatchCoalescer) {
      this._cacheWatchCoalescer.cancel();
      this._cacheWatchCoalescer = null;
    }
    this._cacheWatchCheckNow = null;
  };

  removeUploadedQuestionDrafts = (uploadedQuestions: unknown): void => {
    const uploadedQuestionIds = new Set(
      (Array.isArray(uploadedQuestions) ? uploadedQuestions : [])
        // A draft stored under another id than its own leaves under its own.
        .map((entry) => {
          const uploaded = entry as CreateQuestionsAndSurveysUploadedQuestion & { draftQuestionId?: unknown };
          return String(uploaded?.draftQuestionId || uploaded?.questionId || '')
            .trim()
            .toLowerCase();
        })
        .filter(Boolean),
    );
    if (!uploadedQuestionIds.size) return;
    this.setState((state: CreateQuestionsAndSurveysState) => ({
      questions: state.questions.filter(
        (question) => !uploadedQuestionIds.has(String(question?.id || '').toLowerCase()),
      ),
    }));
  };

  startCacheWatch: () => void = () => {
    this.clearCacheWatch();

    const cacheTarget = this.resolveManagedCacheSeedTargets();
    const { primarySlug, primaryNetId } = cacheTarget;
    const netId = primaryNetId || null;
    if (!netId) return;
    const workerCacheIdentity = this.resolveManagedWorkerCacheIdentity(cacheTarget);
    if (netId === 'worker' && !workerCacheIdentity) return;
    const slug = canonicalizeLegacySessionAlias(primarySlug || '');

    const surveyIdLower = String(this.state.lastSubmittedSurveyId || '').toLowerCase();
    const questionIdsLower = (this.state.uploadedQuestions || [])
      .map((u: CreateQuestionsAndSurveysUploadedQuestion) => String(u.questionId || '').toLowerCase())
      .filter(Boolean);
    if (!surveyIdLower && questionIdsLower.length === 0) return;

    const watchedNamespace = this.state.surveyAddedSuccessfully
      ? 'surveysCache'
      : this.state.questionsAddedSuccessfully
        ? 'questionsCache'
        : null;
    let pollAttempts = 0;
    this._cacheWatchCheckNow = ({ countPollAttempt = false } = {}) => {
      if (countPollAttempt) {
        pollAttempts += 1;
      }
      let loaded = false;
      try {
        const currentIdentity = workerCacheIdentity ? this.resolveManagedWorkerCacheIdentity(cacheTarget) : null;
        const workerIdentityStillMatches =
          !workerCacheIdentity ||
          (!!currentIdentity &&
            currentIdentity.key === workerCacheIdentity.key &&
            workerCanonicalCacheIdentityMatches(
              readManagedCacheSnapshot(watchedNamespace || '', slug)?.[netId],
              workerCacheIdentity,
            ));
        if (workerIdentityStillMatches) {
          loaded = hasSubmittedResourcesInManagedCache({
            slug,
            netId,
            surveyAddedSuccessfully: this.state.surveyAddedSuccessfully,
            questionsAddedSuccessfully: this.state.questionsAddedSuccessfully,
            surveyId: surveyIdLower,
            questionIds: questionIdsLower,
          });
        }
      } catch {
        loaded = false;
      }

      if (loaded) {
        this.clearCacheWatch();
        if (this._isMounted) {
          this.setState(buildCreateSurveyCacheLoadedPatch());
        }
        return true;
      }

      if (countPollAttempt && pollAttempts > 60) {
        this.clearCacheWatch();
      }
      return false;
    };

    this._cacheWatchCoalescer = createCacheUpdateCoalescer(() => {
      if (typeof this._cacheWatchCheckNow === 'function') {
        this._cacheWatchCheckNow({ countPollAttempt: false });
      }
    });

    if (watchedNamespace) {
      this._cacheWatchUnsubscribe = subscribeCacheUpdates((event: CacheWatchUpdateEvent) => {
        if (!event || event.namespace !== watchedNamespace) return;
        if (String(event.slug || '') !== String(slug || '')) return;
        if (this._cacheWatchCoalescer) {
          this._cacheWatchCoalescer.schedule();
        }
      });
    }

    this._cacheWatchTimer = setInterval(() => {
      if (typeof this._cacheWatchCheckNow === 'function') {
        this._cacheWatchCheckNow({ countPollAttempt: true });
      }
    }, 1000);

    this._cacheWatchCheckNow({ countPollAttempt: true });
  };

  // Wagmi-only helpers for network guard
  getWalletChainId: () => Promise<string | null> = async () => {
    try {
      if (typeof window === 'undefined' || !window.ethereum) return null;
      const request = window.ethereum.request as CreateSurveyEthereumRequest;
      const hex = await request({ method: 'eth_chainId' });
      return hex ? String(hex) : null;
    } catch (_error: unknown) {
      return null;
    }
  };

  updateNeedsNetworkSwitch: () => Promise<void> = async () => {
    try {
      const targetId = this.resolveSessionChainId();
      if (!(this.props.provider === 'wagmi' && this.props.loginComplete && Number.isFinite(targetId))) {
        if (this.state.needsNetworkSwitch) this.setState(buildCreateSurveyNetworkSwitchPatch(false));
        return;
      }
      const chainHex = await this.getWalletChainId();
      const walletId = chainHex ? parseInt(chainHex, 16) : null;
      const need = walletId != null && walletId !== targetId;
      if (need !== this.state.needsNetworkSwitch) {
        this.setState(buildCreateSurveyNetworkSwitchPatch(need));
      }
    } catch (e: unknown) {
      surveyLog.warn('CreateQuestionsAndSurveys: fallback', e);
    }
  };

  switchToCorrectNetwork: () => Promise<void> = async () => {
    if (!(window && window.ethereum) || this.props.provider !== 'wagmi') return;
    const request = window.ethereum.request as CreateSurveyEthereumRequest;
    try {
      const targetId = this.resolveSessionChainId();
      if (!Number.isFinite(targetId)) return;
      const chainIdHex = '0x' + Number(targetId).toString(16);
      await request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: chainIdHex }],
      });
      this.setState(buildCreateSurveyNetworkSwitchPatch(false));
    } catch (error: unknown) {
      if (getErrorCode(error) === 4902) {
        try {
          const ch = (this.resolveTargetNetwork() || {}) as CreateSurveyTargetNetworkDetails;
          const rpcUrl = chainHttpRpcNoPath(ch) || chainHttpRpc(ch);
          const native = ch?.nativeCurrency || { name: 'Ether', symbol: 'ETH', decimals: 18 };
          const explorer = ch?.blockExplorers?.default?.url || '';
          const chainIdHex = '0x' + Number(ch?.id || 0).toString(16);

          await request({
            method: 'wallet_addEthereumChain',
            params: [
              {
                chainId: chainIdHex,
                chainName: ch?.name || `Chain ${ch?.id || ''}`,
                nativeCurrency: native,
                rpcUrls: rpcUrl ? [rpcUrl] : [],
                blockExplorerUrls: explorer ? [explorer] : [],
              },
            ],
          });
          this.setState(buildCreateSurveyNetworkSwitchPatch(false));
        } catch (e: unknown) {
          surveyLog.warn('CreateQuestionsAndSurveys: fallback', e);
        }
      }
    }
  };

  // Handle clearing the form
  handleClearForm: () => void = () => {
    this.setState(buildCreateSurveyClearFormConfirmPatch(true));
  };

  cancelClearForm: () => void = () => {
    this.setState(buildCreateSurveyClearFormConfirmPatch(false));
  };

  confirmClearForm: () => void = () => {
    // Reset state
    this.setState(buildCreateSurveyClearFormStatePatch(), () => {
      // Clear localStorage
      this.clearUnfinishedSurveyDraft();
      this.updateSurveyHash();
    });
  };

  createSurvey: () => Promise<void> = async () => {
    if (this._publication) return;
    const validationError = getCreateSurveyValidationError(this.state);
    if (validationError) {
      this.setState(buildCreateSurveyValidationErrorPatch(validationError));
      return;
    }

    if (!this.props.loginComplete) {
      if (typeof this.props.toggleLoginModal === 'function') {
        this.props.toggleLoginModal(true);
        this.setState({
          ...buildCreateSurveySubmitResetPatch(),
          submissionError: '',
          formValidationError: '',
        });
        return;
      }
      this.setState(
        buildCreateSurveySubmitFailurePatch(
          this.state.isStandaloneQuestion ? tr('Log in to create questions.') : tr('Log in to create this survey.'),
        ),
      );
      return;
    }

    const initialSessionConfig = this.getResolvedSessionConfig();
    const initialProjection = resolveSessionCapabilityProjection(initialSessionConfig);
    if (claimsWorkerCanonicalAuthority(initialSessionConfig) && !initialProjection.profileValid) {
      this.setState(buildCreateSurveySubmitFailurePatch(tr('Invalid Worker-canonical session profile.')));
      return;
    }
    const isPureWorkerCanonicalAuthoring = initialProjection.profileValid && initialProjection.isPureWorkerCanonical;
    // Publication owns this scope even if the mounted form changes during an await.
    const submitProps = { ...this.props };
    const submittedState = JSON.parse(JSON.stringify(this.state)) as CreateQuestionsAndSurveysState;
    const cacheTarget = this.resolveManagedCacheSeedTargets();
    const draftKey = buildCreateSurveyDraftStorageKey(this.getActiveSessionSlug());
    const publication: CreateSurveyPublicationContext = {
      sessionSlug: normalizeSessionSlug(this.getActiveSessionSlug() || ''),
      draftKey,
      storedDraft: this._lastSavedUnfinishedSurveyJson,
      submittedDraft: this.serializeUnfinishedSurveyDraft(),
      submittedContent: createSurveyDraftContentKey(submittedState),
      cacheTarget,
      workerCacheIdentity: this.resolveManagedWorkerCacheIdentity(cacheTarget),
      account: String(submitProps.account || ''),
      chainId: isPureWorkerCanonicalAuthoring ? null : this.resolveSessionChainId(initialSessionConfig, submitProps),
    };
    // Claim the operation before the first registry or wallet wait, including same-tick clicks.
    this._publication = publication;
    try {
      this.setState(buildCreateSurveySubmitStartPatch());
      await this.publishDraft(publication, submittedState, submitProps, initialSessionConfig, initialProjection);
    } catch (error) {
      if (this.isPublicationContextCurrent(publication)) {
        this.setState(
          buildCreateSurveySubmitFailurePatch(getErrorMessage(error, tr('An error occurred during submission.'))),
        );
      }
    } finally {
      // A scope change suppresses content patches but the old operation still owns the busy indicator.
      if (this._publication === publication) {
        this._publication = null;
        if (this._isMounted) {
          this.setState((state) =>
            state.isSubmitting && !this._publication ? buildCreateSurveySubmitResetPatch() : null,
          );
        }
      }
    }
  };

  private async publishDraft(
    publication: CreateSurveyPublicationContext,
    submittedState: CreateQuestionsAndSurveysState,
    submitProps: CreateQuestionsAndSurveysProps,
    initialSessionConfig: CreateSurveyResolvedSessionConfig,
    initialProjection: ReturnType<typeof resolveSessionCapabilityProjection>,
  ): Promise<void> {
    const isWorkerCanonicalAuthoring = initialProjection.profileValid && initialProjection.isWorkerCanonical;
    const isPureWorkerCanonicalAuthoring = initialProjection.profileValid && initialProjection.isPureWorkerCanonical;
    const submittedSurveyId = isWorkerCanonicalAuthoring ? this.computeSurveyHash() : submittedState.surveyHash;
    const setPublicationState: typeof this.setState = (update, callback) => {
      if (this.isPublicationContextCurrent(publication)) {
        this.setState(update, () => {
          if (this.isPublicationContextCurrent(publication)) callback?.();
        });
      }
    };
    const sessionConfig = isWorkerCanonicalAuthoring
      ? initialSessionConfig
      : await this.ensureResolvedSessionConfigForSubmit(initialSessionConfig);

    // Wagmi-only network guard (block before any submit work)
    if (!isPureWorkerCanonicalAuthoring && submitProps.provider === 'wagmi') {
      try {
        const targetChainId = this.resolveSessionChainId(sessionConfig, submitProps);
        const targetId = targetChainId != null && Number(targetChainId) > 0 ? Number(targetChainId) : null;
        const chainHex = await this.getWalletChainId();
        const walletId = chainHex ? parseInt(chainHex, 16) : null;
        if (Number.isFinite(targetId) && walletId != null && walletId !== targetId) {
          setPublicationState(buildCreateSurveyNetworkSwitchPatch(true));
          return;
        }
      } catch (e) {
        surveyLog.warn('CreateQuestionsAndSurveys: fallback', e);
      }
    }

    // === NEW: compute sessionName once from props ===
    const _sessionName = String(sessionConfig.sessionName || sessionConfig.slug || publication.sessionSlug || '');

    // Session-scoped slug/config for contract + worker calls
    const sessionSlug = normalizeSessionSlug(sessionConfig.slug || publication.sessionSlug || '');
    const sessionKeyOrCfg = sessionConfig;

    const { title, questions, isStandaloneQuestion, documentURLs, surveyLockGateIds } = submittedState;

    const { gateMap, defaultGateId } = this.resolveGateOptions(sessionConfig, { isStandaloneQuestion });
    const { normalizeKnownGateIds, resolvedSurveyLockGateIds, resolveQuestionSubmitGateIds, needsLit } =
      buildCreateSurveySubmitGatePlan({
        defaultGateId,
        gateMap,
        isStandaloneQuestion,
        questions,
        surveyLockGateIds,
      });

    const chainIdFallback = isPureWorkerCanonicalAuthoring
      ? null
      : this.resolveSessionChainId(sessionConfig, submitProps);

    const litHooks = needsLit ? this.resolveLitHooksForSubmit(sessionConfig, chainIdFallback, submitProps) : null;
    if (needsLit) {
      if (!submitProps.account) {
        setPublicationState(
          buildCreateSurveySubmitFailurePatch(
            tr('Connect a {wallet} to encrypt this survey.', { wallet: t('walletLower') }),
          ),
        );
        return;
      }
      if (!litHooks || typeof litHooks.saveKey !== 'function') {
        setPublicationState(
          buildCreateSurveySubmitFailurePatch(
            tr('Lit hooks not initialized; connect a {wallet} to encrypt.', { wallet: t('walletLower') }),
          ),
        );
        return;
      }
    }

    const buildGateObjectsAndRecipients = (gateIdsIn: unknown) => {
      return buildCreateSurveyGateObjectsAndRecipients({
        buildSbtAccessControlConditions,
        chainIdFallback,
        gateIds: gateIdsIn,
        gateMap,
        normalizeKnownGateIds,
        resolveLitChain,
      }) as { gates: UnknownRecord[]; recipients: CreateSurveyLitRecipient[] };
    };

    const requireRecipientsForGateSelection = ({
      gateIds,
      recipients,
      scopeLabel,
    }: CreateSurveyGateRecipientRequirementArgs = {}) => {
      const selectedGateIds = normalizeKnownGateIds(gateIds);
      if (!selectedGateIds.length) return;
      if (Array.isArray(recipients) && recipients.length > 0) return;
      throw new Error(
        tr('Selected lock {gates} ({ids}) for {scope} do not resolve to valid Lit recipients.', {
          gates: selectedGateIds.length === 1 ? t('gateLower') : t('gatesLower'),
          ids: selectedGateIds.join(', '),
          scope: String(scopeLabel || tr('content')),
        }),
      );
    };

    const encryptValueWithRecipients = async ({
      value,
      maskedValue,
      contextLabel,
      surveyId,
      qId,
      recipients,
    }: CreateSurveyEncryptValueArgs): Promise<CreateSurveyEncryptValueResult> => {
      if (isEncryptableFieldValueEmpty(value)) return { value, encrypted: null };

      if (!litHooks || typeof litHooks.saveKey !== 'function') {
        throw new Error(tr('Lit hooks not initialized.'));
      }
      if (!Array.isArray(recipients) || recipients.length === 0) {
        throw new Error(tr('Selected {gate} does not provide any Lit recipients.', { gate: t('gateLower') }));
      }

      const combinedAccessControlConditions = combineLitRecipientAccessControlConditions(recipients);

      const envelope = await cryptoUtils.encryptEnvelopeValue(value, {
        providerLike: submitProps.provider,
        account: submitProps.account,
        chainId: chainIdFallback,
        surveyId,
        qId,
        contextLabel,
        lit: {
          saveKey: litHooks.saveKey,
          accessControlConditions: combinedAccessControlConditions.length
            ? combinedAccessControlConditions
            : recipients[0]?.accessControlConditions,
          chain: recipients[0]?.chain || null,
          ...(litHooks.litNetwork ? { litNetwork: litHooks.litNetwork } : {}),
          ...(litHooks.connectTimeout ? { connectTimeout: litHooks.connectTimeout } : {}),
          ...(litHooks.providerLike ? { providerLike: litHooks.providerLike } : {}),
          ...(litHooks.resourceAbilityRequests ? { resourceAbilityRequests: litHooks.resourceAbilityRequests } : {}),
          recipients,
        },
      });

      return { value: maskedValue, encrypted: envelope };
    };

    try {
      if (isStandaloneQuestion) {
        if (questions.length === 0) {
          alert(tr('Please add at least one question.'));
          setPublicationState(buildCreateSurveySubmitResetPatch());
          return;
        }
        setPublicationState(buildCreateSurveySubmitProgressPatch({ progress: 10, submitStep: 1 }));

        const uniqueQuestions = this.removeDuplicateQuestions(questions) as CreateQuestionsAndSurveysQuestion[];

        const questionDataArray = await Promise.all(
          uniqueQuestions.map(async (q) => {
            const validOptions = normalizePayloadQuestionOptions(q.type, q.options);

            const surveyContextId = q.associatedSurveyId || ethers.constants.HashZero;
            const cleanTags = normalizeTagList(q.tags);
            let promptValue: unknown = q.prompt;
            let optionsValue: unknown = validOptions;
            let tagsValue: unknown = cleanTags;
            let promptEncrypted: unknown = null;
            let optionsEncrypted: unknown = null;
            let tagsEncrypted: unknown = null;

            const effectiveGateIds = resolveQuestionSubmitGateIds(q);
            const questionEncryption = effectiveGateIds.length ? buildGateObjectsAndRecipients(effectiveGateIds) : null;
            requireRecipientsForGateSelection({
              gateIds: effectiveGateIds,
              recipients: questionEncryption?.recipients,
              scopeLabel: tr('question {id}', { id: String(q.id) }),
            });

            if (questionEncryption && questionEncryption.recipients.length) {
              const { recipients } = questionEncryption;

              const promptResult = await encryptValueWithRecipients({
                value: q.prompt,
                maskedValue: '[encrypted]',
                contextLabel: `question:${q.id}:prompt`,
                surveyId: surveyContextId,
                qId: `${q.id}:prompt`,
                recipients,
              });
              promptValue = promptResult.value;
              promptEncrypted = promptResult.encrypted;

              if (Array.isArray(validOptions) && validOptions.length > 0) {
                const optionsResult = await encryptValueWithRecipients({
                  value: validOptions,
                  maskedValue: [],
                  contextLabel: `question:${q.id}:options`,
                  surveyId: surveyContextId,
                  qId: `${q.id}:options`,
                  recipients,
                });
                optionsValue = optionsResult.value;
                optionsEncrypted = optionsResult.encrypted;
              }

              if (cleanTags.length > 0) {
                const tagsResult = await encryptValueWithRecipients({
                  value: cleanTags,
                  maskedValue: [],
                  contextLabel: `question:${q.id}:tags`,
                  surveyId: surveyContextId,
                  qId: `${q.id}:tags`,
                  recipients,
                });
                tagsValue = tagsResult.value;
                tagsEncrypted = tagsResult.encrypted;
              }
            }

            const qD: CreateQuestionsCacheQuestionRow = {
              id: q.id,
              type: q.type,
              prompt: promptValue,
              options: optionsValue,
              singleSelect: resolvePayloadSingleSelect(q.type, q.singleSelect),
              ...questionAnswerSettings(q),
              tags: tagsValue,
              creator: submitProps.account,
              associatedSurveyId: surveyContextId,
              sessionName: _sessionName,
              sessionSlug: sessionSlug || '',
            };
            if (questionEncryption && questionEncryption.recipients.length) {
              qD.encryption = buildAuthoringEncryptionPayload({
                gates: questionEncryption.gates,
                targets: { questions: true, questionTags: true },
              });
              if (promptEncrypted) qD.promptEncrypted = promptEncrypted;
              if (optionsEncrypted) qD.optionsEncrypted = optionsEncrypted;
              if (tagsEncrypted) qD.tagsEncrypted = tagsEncrypted;
            }
            return qD;
          }),
        );
        questionDataArray.forEach((questionData, index) => {
          validateNoLockedPlaintextInPayload(questionData, {
            family: 'question_metadata',
            path: `question metadata[${index}]`,
          });
        });
        // Step 2: publish the durable index entry for this session.
        setPublicationState(buildCreateSurveySubmitProgressPatch({ progress: 50, submitStep: 2 }));

        const questionIdsForContract = uniqueQuestions.map((q) => q.id);
        let submittedQuestions: unknown[] = [];
        if (isWorkerCanonicalAuthoring) {
          const workerResult = await workerCanonicalAuthoringPort.publishQuestions(
            {
              account: submitProps.account,
              providerLike: submitProps.provider,
              questions: questionDataArray,
              sessionConfig,
              sessionSlug,
            },
            { loadPublishedQuestionMatcher: loadWorkerCanonicalQuestionMatcher },
          );
          submittedQuestions = workerResult.uploadedQuestions;
        } else {
          const surveyIdsForContract = uniqueQuestions.map((q) => q.associatedSurveyId || ethers.constants.HashZero);
          const addQuestionsResult = await contractScriptsForSubmit.addQuestions(
            submitProps.provider,
            questionIdsForContract,
            questionDataArray,
            surveyIdsForContract,
            sessionKeyOrCfg,
          );
          if (!addQuestionsResult || !addQuestionsResult.receipt) {
            throw new Error('addQuestions did not return a transaction receipt.');
          }
          submittedQuestions = Array.isArray(addQuestionsResult.uploadedQuestions)
            ? addQuestionsResult.uploadedQuestions
            : [];
        }

        if (!submitProps.preformedQuestions) this.clearUnfinishedSurveyDraft(publication);
        await this.seedUploadedQuestionsCache({
          publication,
          questionDataArray,
          uploadedQuestions: submittedQuestions,
          sourceQuestions: uniqueQuestions,
        });
        // Show the receipt for this submission even if the author has already started the next draft.
        const keepDraft = !!submitProps.preformedQuestions || !this.isPublicationDraftCurrent(publication);
        // Listed by the id each question is stored under, which random IDs can make another than the draft's.
        const uploadedQuestionPrompts = Object.fromEntries(
          uniqueQuestions.map((q, index) => [
            String(
              (submittedQuestions[index] as { questionId?: unknown } | undefined)?.questionId || q.id || '',
            ).toLowerCase(),
            String(q.prompt || '').trim(),
          ]),
        );
        const unchangedSinceSubmit = createSurveyDraftContentKey(this.state) === publication.submittedContent;
        // Uploaded drafts leave before the submit settles, so a batch held back meanwhile arrives as new drafts.
        if (submitProps.preformedQuestions && submitProps.appendPreformedQuestions) {
          if (this.isPublicationContextCurrent(publication)) this.removeUploadedQuestionDrafts(submittedQuestions);
        }
        setPublicationState(
          {
            ...(keepDraft
              ? buildCreateSurveyQuestionsSubmitSuccessPatch({ uploadedQuestions: submittedQuestions })
              : buildCreateSurveyQuestionsSubmitSuccessPatch({
                  resetDraft: true,
                  uploadedQuestions: submittedQuestions,
                })),
            uploadedQuestionPrompts,
          },
          () => {
            if (!keepDraft || unchangedSinceSubmit) {
              this._initialDraftContent = createSurveyDraftContentKey(this.state);
              this.props.onDraftEditedChange?.(false);
            }
            this.startCacheWatch();
            submitProps.onQuestionsSubmitted?.();
            if (submitProps.preformedQuestions && submitProps.miniaturized && submitProps.onUploadComplete) {
              submitProps.onUploadComplete(null);
            }
          },
        );
      } else {
        if (!title.trim()) {
          alert(tr('Please enter a survey title.'));
          setPublicationState(buildCreateSurveySubmitResetPatch());
          return;
        }
        // Worker ids carry the uploading account, so recompute them at submit.
        const surveyIDForUpload = submittedSurveyId;
        if (!surveyIDForUpload) {
          setPublicationState(
            buildCreateSurveySubmitBlockingErrorPatch(tr('Internal error: Survey ID could not be generated.')),
          );
          return;
        }

        const uniqueQuestions = this.removeDuplicateQuestions(questions) as CreateQuestionsAndSurveysQuestion[];

        const questionDataArray = await Promise.all(
          uniqueQuestions.map(async (q) => {
            const validOptions = normalizePayloadQuestionOptions(q.type, q.options);
            const cleanTags = normalizeTagList(q.tags);

            let promptValue: unknown = q.prompt;
            let optionsValue: unknown = validOptions;
            let tagsValue: unknown = cleanTags;
            let promptEncrypted: unknown = null;
            let optionsEncrypted: unknown = null;
            let tagsEncrypted: unknown = null;

            const effectiveGateIds = resolveQuestionSubmitGateIds(q);
            const questionEncryption = effectiveGateIds.length ? buildGateObjectsAndRecipients(effectiveGateIds) : null;
            requireRecipientsForGateSelection({
              gateIds: effectiveGateIds,
              recipients: questionEncryption?.recipients,
              scopeLabel: tr('question {id}', { id: String(q.id) }),
            });

            if (questionEncryption && questionEncryption.recipients.length) {
              const { recipients } = questionEncryption;

              const promptResult = await encryptValueWithRecipients({
                value: q.prompt,
                maskedValue: '[encrypted]',
                // i18n-ignore: encryption context id
                contextLabel: `survey:${surveyIDForUpload}:question:${q.id}:prompt`,
                surveyId: surveyIDForUpload,
                qId: `${q.id}:prompt`,
                recipients,
              });
              promptValue = promptResult.value;
              promptEncrypted = promptResult.encrypted;

              if (Array.isArray(validOptions) && validOptions.length > 0) {
                const optionsResult = await encryptValueWithRecipients({
                  value: validOptions,
                  maskedValue: [],
                  // i18n-ignore: encryption context id
                  contextLabel: `survey:${surveyIDForUpload}:question:${q.id}:options`,
                  surveyId: surveyIDForUpload,
                  qId: `${q.id}:options`,
                  recipients,
                });
                optionsValue = optionsResult.value;
                optionsEncrypted = optionsResult.encrypted;
              }

              if (cleanTags.length > 0) {
                const tagsResult = await encryptValueWithRecipients({
                  value: cleanTags,
                  maskedValue: [],
                  // i18n-ignore: encryption context id
                  contextLabel: `survey:${surveyIDForUpload}:question:${q.id}:tags`,
                  surveyId: surveyIDForUpload,
                  qId: `${q.id}:tags`,
                  recipients,
                });
                tagsValue = tagsResult.value;
                tagsEncrypted = tagsResult.encrypted;
              }
            }

            const base: CreateQuestionsCacheQuestionRow = {
              id: q.id,
              type: q.type,
              prompt: promptValue,
              options: optionsValue,
              singleSelect: resolvePayloadSingleSelect(q.type, q.singleSelect),
              ...questionAnswerSettings(q),
              tags: tagsValue,
              creator: submitProps.account,
              associatedSurveyId: surveyIDForUpload,
              sessionName: _sessionName,
              sessionSlug: sessionSlug || '',
            };
            if (questionEncryption && questionEncryption.recipients.length) {
              base.encryption = buildAuthoringEncryptionPayload({
                gates: questionEncryption.gates,
                targets: { questions: true, questionTags: true },
              });
              if (promptEncrypted) base.promptEncrypted = promptEncrypted;
              if (optionsEncrypted) base.optionsEncrypted = optionsEncrypted;
              if (tagsEncrypted) base.tagsEncrypted = tagsEncrypted;
            }
            return base;
          }),
        );
        questionDataArray.forEach((questionData, index) => {
          validateNoLockedPlaintextInPayload(questionData, {
            family: 'question_metadata',
            path: `question metadata[${index}]`,
          });
        });
        const questionIdsForContract = uniqueQuestions.map((q) => q.id);

        // Fetch current block number for creationBlock optimization
        let creationBlock = 0;
        if (!isWorkerCanonicalAuthoring) {
          try {
            creationBlock = await contractScriptsForSubmit.getLatestBlockNumber(submitProps.provider, sessionKeyOrCfg);
          } catch (e) {
            surveyLog.warn('Could not fetch creationBlock, defaulting to 0', e);
          }
        }

        let surveyTitleValue: unknown = title;
        let surveyTitleEncrypted: unknown = null;
        let docUrlsValue: unknown = sanitizeDocumentUrls(documentURLs);
        let docUrlsEncrypted: unknown = null;

        const surveyEncryption = resolvedSurveyLockGateIds.length
          ? buildGateObjectsAndRecipients(resolvedSurveyLockGateIds)
          : null;
        requireRecipientsForGateSelection({
          gateIds: resolvedSurveyLockGateIds,
          recipients: surveyEncryption?.recipients,
          scopeLabel: tr('survey'),
        });

        if (surveyEncryption && surveyEncryption.recipients.length) {
          const { recipients } = surveyEncryption;

          const titleResult = await encryptValueWithRecipients({
            value: title,
            maskedValue: '[encrypted]',
            contextLabel: `survey:${surveyIDForUpload}:title`,
            surveyId: surveyIDForUpload,
            qId: 'survey:title',
            recipients,
          });
          surveyTitleValue = titleResult.value;
          surveyTitleEncrypted = titleResult.encrypted;

          const docsResult = await encryptValueWithRecipients({
            value: docUrlsValue,
            maskedValue: [],
            contextLabel: `survey:${surveyIDForUpload}:docurls`,
            surveyId: surveyIDForUpload,
            qId: 'survey:docUrls',
            recipients,
          });
          docUrlsValue = docsResult.value;
          docUrlsEncrypted = docsResult.encrypted;
        }

        const completeSurveyData: UnknownRecord = {
          surveyID: surveyIDForUpload,
          title: surveyTitleValue,
          questionIDs: questionIdsForContract,
          creator: submitProps.account,
          documentURLs: docUrlsValue,
          sessionName: _sessionName,
          sessionSlug: sessionSlug || '',
          creationBlock: creationBlock,
        };
        if (surveyEncryption && surveyEncryption.recipients.length) {
          completeSurveyData.encryption = buildAuthoringEncryptionPayload({
            gates: surveyEncryption.gates,
            targets: { survey: true, docUrls: true },
          });
          if (surveyTitleEncrypted) completeSurveyData.titleEncrypted = surveyTitleEncrypted;
          if (docUrlsEncrypted) completeSurveyData.documentURLsEncrypted = docUrlsEncrypted;
        }
        validateNoLockedPlaintextInPayload(completeSurveyData, {
          family: 'survey_metadata',
          path: 'survey metadata',
        });

        // Step 1: Upload to Arweave (survey.json)
        setPublicationState(buildCreateSurveySubmitProgressPatch({ progress: 30, submitStep: 1 }));
        let surveyArweaveTxId = '';
        if (!isWorkerCanonicalAuthoring) {
          const arweaveKey = await getEffectiveArweaveKey({
            sessionSlug,
            sessionConfig: sessionConfig as CreateSurveyEffectiveArweaveSessionConfig,
            context: {
              account: submitProps.account,
              providerLike: submitProps.provider as CreateSurveyResourceKeyProviderLike,
              chainId: chainIdFallback,
            },
          });
          const surveyDataString = JSON.stringify(completeSurveyData);
          const cloudflareSurveyStorage = usesCloudflareSessionStorageForCreateSurvey(sessionConfig, {
            resource: 'surveys',
          });
          if (!cloudflareSurveyStorage) {
            try {
              surveyArweaveTxId = String(
                (await arweaveClient.uploadDataToArweave(surveyDataString, 'json', {
                  arweaveJwk: arweaveKey?.arweaveJwk || '',
                  forceDirectArweaveUpload: arweaveKey?.source === 'local' && !!arweaveKey?.arweaveJwk,
                  sessionSlug,
                  sessionConfig,
                  context: {
                    account: submitProps.account,
                    providerLike: submitProps.provider,
                    chainId: chainIdFallback,
                  },
                })) || '',
              );
            } catch (error: unknown) {
              const resettableError = error as { resetSubmitProgress?: boolean };
              if (error && typeof error === 'object') {
                resettableError.resetSubmitProgress = true;
              }
              throw error;
            }
          }
        }

        // Step 2: publish the durable session index or the configured contract.
        setPublicationState(buildCreateSurveySubmitProgressPatch({ progress: 60, submitStep: 2 }));
        let addSurveyResult: UnknownRecord;
        if (isWorkerCanonicalAuthoring) {
          addSurveyResult = await workerCanonicalAuthoringPort.publishSurvey(
            {
              account: submitProps.account,
              providerLike: submitProps.provider,
              questions: questionDataArray,
              sessionConfig,
              sessionSlug,
              survey: completeSurveyData,
            },
            { loadPublishedQuestionMatcher: loadWorkerCanonicalQuestionMatcher },
          );
          // What this browser keeps of the survey lists its questions as they were stored.
          if (Array.isArray(addSurveyResult.storedQuestionIds))
            completeSurveyData.questionIDs = addSurveyResult.storedQuestionIds;
        } else {
          addSurveyResult = await contractScriptsForSubmit.addSurveyWithQuestions(
            submitProps.provider,
            surveyIDForUpload,
            completeSurveyData,
            questionIdsForContract,
            questionDataArray,
            sessionKeyOrCfg,
          );
          if (!addSurveyResult || !addSurveyResult.receipt) {
            throw new Error('addSurveyWithQuestions did not return a transaction receipt.');
          }
        }
        const submittedSurveyStorageRef = resolvePayloadStorageRef({
          storageRef: addSurveyResult.surveyStorageRef,
          arweaveTxId: addSurveyResult.surveyArweaveTxId || surveyArweaveTxId,
          resource: 'surveys',
        });
        const submittedSurveyArweaveTxId =
          getLegacyArweaveTxId({
            storageRef: submittedSurveyStorageRef,
            arweaveTxId: addSurveyResult.surveyArweaveTxId || surveyArweaveTxId,
          }) || surveyArweaveTxId;
        await this.seedUploadedQuestionsCache({
          publication,
          questionDataArray,
          uploadedQuestions:
            Array.isArray(addSurveyResult.uploadedQuestions) && addSurveyResult.uploadedQuestions.length
              ? addSurveyResult.uploadedQuestions
              : questionIdsForContract.map((questionId) => ({ questionId })),
          sourceQuestions: uniqueQuestions,
        });
        await this.seedSubmittedSurveyCache({
          publication,
          surveyData: completeSurveyData,
          surveyId: surveyIDForUpload,
          sourceTitle: title,
          sourceDocumentUrls: documentURLs,
        });

        if (!submitProps.preformedQuestions) this.clearUnfinishedSurveyDraft(publication);
        if (!submitProps.preformedQuestions && this.isPublicationDraftCurrent(publication)) {
          // Preserve existing group caches and let cache-watch/event refresh converge.
          setPublicationState(
            buildCreateSurveySurveySubmitSuccessPatch({
              resetDraft: true,
              surveyArweaveTxId: submittedSurveyArweaveTxId,
              surveyId: surveyIDForUpload,
            }),
            () => {
              this._initialDraftContent = createSurveyDraftContentKey(this.state);
              this.props.onDraftEditedChange?.(false);
              this.startCacheWatch();
            },
          );
        } else {
          const unchangedSinceSubmit = createSurveyDraftContentKey(this.state) === publication.submittedContent;
          setPublicationState(
            buildCreateSurveySurveySubmitSuccessPatch({
              surveyArweaveTxId: submittedSurveyArweaveTxId,
              surveyId: surveyIDForUpload,
            }),
            () => {
              if (unchangedSinceSubmit) {
                this._initialDraftContent = createSurveyDraftContentKey(this.state);
                this.props.onDraftEditedChange?.(false);
              }
              this.startCacheWatch();
              if (submitProps.preformedQuestions && submitProps.miniaturized && submitProps.onUploadComplete) {
                submitProps.onUploadComplete(surveyIDForUpload);
              }
            },
          );
        }
      }
    } catch (error: unknown) {
      surveyLog.error('[CreateQuestionsAndSurveys] Failed to create survey/questions:', error);
      const shouldResetSubmitProgress = !!(error as { resetSubmitProgress?: unknown } | null | undefined)
        ?.resetSubmitProgress;
      setPublicationState(
        buildCreateSurveySubmitCatchPatch({
          errorMessage: getErrorMessage(error, tr('An error occurred during submission.')),
          shouldResetSubmitProgress,
          showSubmitSteps: this.state.showSubmitSteps,
          submitStep: this.state.submitStep,
        }),
      );
    }
  }

  handleSubmitButtonClick: () => void = () => {
    const { isSubmitting, submissionError } = this.state;
    if (isSubmitting) return;
    if (submissionError) {
      this.copyWithNotice(
        submissionError,
        {
          refused: tr("Copying isn't allowed here, so the error wasn't copied."),
          selected: tr("Copying isn't allowed here, so the error is selected. Copy it yourself."),
        },
        this.submissionErrorRef.current,
      );
      return;
    }
    this.createSurvey();
  };

  toggleShowJson: () => void = () => {
    this.setState((prev: CreateQuestionsAndSurveysState) => ({ showJson: !prev.showJson }));
  };

  copyQuestionIdToClipboard = (qid: unknown): void => {
    this.copyWithNotice(
      String(qid),
      { refused: tr("Copying isn't allowed here, so the question ID wasn't copied.") },
      null,
    );
  };

  copySurveyIdToClipboard = (surveyID: unknown): void => {
    if (!surveyID) return;
    this.copyWithNotice(
      String(surveyID),
      { refused: tr("Copying isn't allowed here, so the survey ID wasn't copied.") },
      null,
      () => this.setCopySuccessState('copySurveyIdSuccess', 2000),
    );
  };

  copySurveyLinkToClipboard = (surveyID: unknown = null): void => {
    let finalID = surveyID || this.state.lastSubmittedSurveyId || this.state.surveyHash;
    if (!finalID) return;
    const slug = this.getActiveSessionSlug();
    const link = `${window.location.origin}/survey/${String(finalID)}${slug ? `?session=${encodeURIComponent(slug)}` : ''}`;
    this.copyWithNotice(link, { refused: tr("Copying isn't allowed here, so the link wasn't copied.") }, null, () =>
      this.setCopySuccessState('copySurveyLinkSuccess', 2000),
    );
  };

  handleAutoQuestionsGenerated: (
    questionsArray: CreateSurveyAutoGeneratedQuestionInput[],
    docURLs?: unknown[],
    aiTitle?: unknown,
  ) => void = (questionsArray, docURLs, aiTitle) => {
    this.clearUnfinishedSurveyDraft();

    const built: CreateQuestionsAndSurveysQuestion[] = questionsArray.map((q, index: number) => {
      const aiTags = normalizeTagList(q.tags);
      const tagsToSet = this.state.autoPopulateAiTags ? [...new Set(aiTags)] : [];
      const singleSelect = resolveQuestionSingleSelect(q);
      return {
        id: q.id || this.generateQuestionId(q.type, q.prompt, q.options, singleSelect, q.voiceCredits),
        type: q.type,
        prompt: q.prompt,
        options: normalizeAuthoringQuestionOptions(q.type, q.options),
        ...questionAnswerSettings(q),
        singleSelect,
        uiKey: q.uiKey || `auto-${index}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        tags: tagsToSet,
        aiGeneratedTagsFromSource: [...aiTags],
        currentTagInputValue: '',
        isGeneratingTags: false,
      };
    });
    // Never discard a manual draft: add the generated questions after it and keep
    // its title and Survey/Questions mode. An empty draft takes the AI result as is.
    const draftQuestions = this.state.questions || [];
    const draftTitle = String(this.state.title || '').trim();
    const hasDraft = draftQuestions.length > 0 || draftTitle !== '';
    const draftKeys = new Set(draftQuestions.map(this.sameQuestionKey));
    const added = hasDraft ? built.filter((question) => !draftKeys.has(this.sameQuestionKey(question))) : built;
    const firstKey = added.length > 0 ? added[0].uiKey : null;
    const generatedDraftPatch = buildCreateSurveyAutoGeneratedDraftPatch({
      documentURLs: sanitizeDocumentUrls([...(hasDraft ? this.state.documentURLs || [] : []), ...(docURLs || [])]),
      focusTargetUiKey: firstKey,
      questions: [...(hasDraft ? draftQuestions : []), ...added],
      title: draftTitle ? this.state.title : aiTitle || '',
    });

    this.setState(
      hasDraft
        ? { ...generatedDraftPatch, isStandaloneQuestion: this.state.isStandaloneQuestion }
        : generatedDraftPatch,
      () => {
        this.updateSurveyHash();
        this.saveToLocalStorage();
      },
    );
  };

  handleAutoPopulateAiTagsToggle: () => void = () => {
    this.setState((prevState: CreateQuestionsAndSurveysState) => {
      const newAutoPopulateState = !prevState.autoPopulateAiTags;
      const updatedQuestions = prevState.questions.map((q) => {
        let newTags = normalizeTagList(q.tags);
        if (newAutoPopulateState) {
          const sourceTags = normalizeTagList(q.aiGeneratedTagsFromSource);
          const currentTagSet = new Set<string>(newTags);
          sourceTags.forEach((tag) => {
            if (!currentTagSet.has(tag)) {
              newTags.push(tag);
            }
          });
        }
        return { ...q, tags: newTags };
      });
      return {
        autoPopulateAiTags: newAutoPopulateState,
        questions: updatedQuestions,
      };
    }, this.saveToLocalStorage);
  };

  suggestTagsForQuestion = suggestTagsForQuestion.bind(this);

  removeTagFromQuestion = (qIndex: number, tagIndexToRemove: number): void => {
    this.setState((prevState: CreateQuestionsAndSurveysState) => {
      return {
        questions: buildCreateSurveyQuestionTagRemovalList({
          questions: prevState.questions,
          questionIndex: qIndex,
          tagIndexToRemove,
        }),
      };
    }, this.saveToLocalStorage);
  };

  handleCurrentTagInputChange = (qIndex: number, value: unknown): void => {
    this.setState((prevState: CreateQuestionsAndSurveysState) => {
      return {
        questions: buildCreateSurveyQuestionTagInputValueList({
          questions: prevState.questions,
          questionIndex: qIndex,
          value,
        }),
      };
    }, this.saveToLocalStorage);
  };

  handleTagInputKeyDown = (qIndex: number, event: CreateSurveyTagInputKeyEvent): void => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      this.processTagInput(qIndex);
    }
  };

  processTagInput = (qIndex: number): void => {
    this.setState((prevState: CreateQuestionsAndSurveysState) => {
      return {
        questions: buildCreateSurveyQuestionTagCommitList({
          questions: prevState.questions,
          questionIndex: qIndex,
        }),
      };
    }, this.saveToLocalStorage);
  };

  removeDocumentURL = (indexToRemove: number): void => {
    this.setState(
      (prevState: CreateQuestionsAndSurveysState) => {
        const next = prevState.documentURLs.filter((_, index) => index !== indexToRemove);
        return {
          documentURLs: next,
          // docURLInput remains separate buffer
        };
      },
      () => {
        this.updateSurveyHash();
        this.saveToLocalStorage();
      },
    );
  };

  copyJsonPreview = (jsonData: unknown, shown: Element | null): void => {
    const notices = {
      refused: tr("Copying isn't allowed here, so the JSON wasn't copied."),
      selected: tr("Copying isn't allowed here, so the JSON is selected. Copy it yourself."),
    };
    this.copyWithNotice(JSON.stringify(jsonData, null, 2), notices, shown, () =>
      this.setCopySuccessState('copyJsonSuccess', 1500),
    );
  };

  // AI prompt panel handlers
  toggleAIPrompt: () => void = () => {
    this.setState(
      (prev: CreateQuestionsAndSurveysState) => {
        const nextOpen = !prev.showAIPrompt;
        return {
          showAIPrompt: nextOpen,
          aiPromptText: !prev.aiPromptLoaded && nextOpen ? seedGenPrompt : prev.aiPromptText,
          aiPromptLoaded: prev.aiPromptLoaded || nextOpen,
        };
      },
      () => {
        if (this.state.showAIPrompt) this.refreshAIPromptModelLabel();
      },
    );
  };

  copyAIPromptToClipboard = (event: React.MouseEvent<HTMLButtonElement>): void => {
    const text = this.state.aiPromptText || '';
    if (!text) return;
    const notices = {
      refused: tr("Copying isn't allowed here, so the prompt wasn't copied."),
      selected: tr("Copying isn't allowed here, so the prompt is selected. Copy it yourself."),
    };
    this.copyWithNotice(text, notices, event.currentTarget.parentElement?.querySelector('pre') ?? null, () =>
      this.setCopySuccessState('aiPromptCopySuccess', 1500),
    );
  };

  renderTypePreview: (type: unknown) => React.ReactNode = (type) => {
    if (!type || type === 'Question Type') return null;
    const pill = (txt: string) => (
      <span key={txt} style={CREATE_SURVEY_TYPE_PREVIEW_PILL_STYLE}>
        {txt}
      </span>
    );
    if (type === 'binary') {
      return (
        <div style={CREATE_SURVEY_TYPE_PREVIEW_BOX_STYLE}>
          <div style={CREATE_SURVEY_TYPE_PREVIEW_HEADING_STYLE}>{tr('Example:')}</div>
          {pill(tr('Agree'))}
          {pill(tr('Unsure'))}
          {pill(tr('Disagree'))}
        </div>
      );
    }
    if (type === 'quadratic')
      return (
        <p>{tr('{credits} voice credits. +3 or −3 votes costs 9 credits.', { credits: DEFAULT_VOICE_CREDITS })}</p>
      );
    if (type === 'multichoice') {
      return (
        <div style={CREATE_SURVEY_TYPE_PREVIEW_BOX_STYLE}>
          <div style={CREATE_SURVEY_TYPE_PREVIEW_HEADING_STYLE}>{tr('Example options:')}</div>
          {pill(tr('Option A'))}
          {pill(tr('Option B'))}
          {pill(tr('Option C'))}
        </div>
      );
    }
    if (type === 'rating') {
      return (
        <div style={CREATE_SURVEY_TYPE_PREVIEW_BOX_STYLE}>
          <div style={CREATE_SURVEY_TYPE_PREVIEW_HEADING_STYLE}>{tr('Example slider (0–10)')}</div>
          <div style={CREATE_SURVEY_RATING_PREVIEW_TRACK_STYLE} />
        </div>
      );
    }
    return (
      <div style={CREATE_SURVEY_TYPE_PREVIEW_BOX_STYLE}>
        <div style={CREATE_SURVEY_TYPE_PREVIEW_HEADING_STYLE}>{tr('Example freeform input')}</div>
        <div style={CREATE_SURVEY_FREEFORM_PREVIEW_STYLE} />
      </div>
    );
  };

  // Visual type selector
  // The submit button alone, or on one line with what the page puts beside it.
  wrapSubmitRow = (button: React.ReactElement) =>
    this.props.submitRowClassName ? (
      <div className={this.props.submitRowClassName}>
        {this.props.submitAccessory}
        {button}
      </div>
    ) : (
      button
    );

  renderTypeSelector: () => React.ReactNode = () => {
    return (
      <div className={styles.typeSelectorBlock}>
        <div className={styles.typeSelectorLabel}>{tr('Choose Question Type')}</div>
        <div className={styles.typeSelectorGrid} role="group" aria-label={tr('Question types')}>
          <button
            type="button"
            className={styles.typeButton}
            onClick={() => this.quickAdd('binary')}
            aria-label={tr('Add Binary question')}
          >
            <div className={styles.typeTitle}>{tr('Binary')}</div>
            <div className={styles.typePreviewRow}>
              <span className={buildCreateSurveyTypePillClassName(styles, 'agree')}>{tr('Agree')}</span>
              <span className={buildCreateSurveyTypePillClassName(styles, 'unsure')}>{tr('Unsure')}</span>
              <span className={buildCreateSurveyTypePillClassName(styles, 'disagree')}>{tr('Disagree')}</span>
            </div>
          </button>

          <button
            type="button"
            className={styles.typeButton}
            onClick={() => this.quickAdd('rating')}
            aria-label={tr('Add Rating question')}
          >
            <div className={styles.typeTitle}>{tr('Rating')}</div>
            <div className={styles.ratingPreview} aria-hidden="true">
              <span className={styles.ratingPreviewEndpoint}>1</span>
              <span className={styles.ratingPreviewWrap}>
                <span className={styles.ratingPreviewFill} />
                <span className={styles.ratingPreviewHandle} />
              </span>
              <span className={styles.ratingPreviewEndpoint}>10</span>
            </div>
          </button>

          <button
            type="button"
            className={styles.typeButton}
            onClick={() => this.quickAdd('multichoice')}
            aria-label={tr('Add Multichoice question')}
          >
            <div className={styles.typeTitle}>{tr('Multichoice')}</div>
            <div className={styles.typePreviewRow}>
              <span className={styles.pill}>{tr('Option 1')}</span>
              <span className={styles.pill}>{tr('Option 2')}</span>
              <span className={styles.pill}>{tr('Option 3')}</span>
            </div>
          </button>

          <button
            type="button"
            className={styles.typeButton}
            onClick={() => this.quickAdd('quadratic')}
            aria-label={tr('Add Quadratic allocation question')}
          >
            <div className={styles.typeTitle}>{tr('Quadratic allocation')}</div>
            <QuadraticTypePreview />
          </button>

          <button
            type="button"
            className={styles.typeButton}
            onClick={() => this.quickAdd('freeform')}
            aria-label={tr('Add Freeform question')}
          >
            <div className={styles.typeTitle}>{tr('Freeform')}</div>
            <div className={styles.freeformPreview} aria-hidden="true">
              {tr('Write an answer...')}
            </div>
          </button>
        </div>
      </div>
    );
  };

  render() {
    const {
      title,
      questions,
      isSubmitting,
      progress,
      showJson,
      isStandaloneQuestion,
      surveyAddedSuccessfully,
      questionsAddedSuccessfully,
      uploadedQuestions,
      submissionError,
      showAutoTool,
      documentURLs,
      lastSubmittedSurveyId,
      autoPopulateAiTags,
      lastSubmittedSurveyArweaveTxId,
      submitStep,
      surveyLockGateIds,
      openLockKey,
      formValidationError,
    } = this.state;
    const docUrlErrorId = 'ce-create-doc-url-error';
    const safeDocumentUrls = sanitizeDocumentUrls(documentURLs);
    const renderedQuestions = questions as CreateSurveyRenderedQuestion[];
    const uploadedQuestionEntries = uploadedQuestions as CreateSurveyUploadedQuestionEntry[];
    const hasAuthoredDraftContent =
      questions.length > 0 ||
      title.trim() !== '' ||
      safeDocumentUrls.length > 0 ||
      surveyAddedSuccessfully ||
      questionsAddedSuccessfully;
    // Pile entry starts in AI mode, so hide the survey/questions switch until
    // the user either starts manual authoring or generation produces content.
    const showModeToggle =
      !this.props.hideSurveyQuestionToggleUntilAuthoring || !showAutoTool || hasAuthoredDraftContent;

    const surveyIDForDisplay = lastSubmittedSurveyId || this.state.surveyHash;
    const sessionConfig = this.getSessionConfig();
    const resolvedSessionConfig = this.getResolvedSessionConfig();
    const sessionProjection = resolveSessionCapabilityProjection(resolvedSessionConfig);
    const isWorkerCanonicalAuthoring = sessionProjection.profileValid && sessionProjection.isWorkerCanonical;
    const isPureWorkerCanonicalAuthoring = sessionProjection.profileValid && sessionProjection.isPureWorkerCanonical;
    const { gateOptions, defaultGateId } = this.resolveGateOptions(resolvedSessionConfig, { isStandaloneQuestion });
    const gateOptionsList = (Array.isArray(gateOptions) ? gateOptions : []) as CreateSurveyGateOption[];
    const hasSelectableGateOptions = gateOptionsList.length > 0;
    const gateIdSet: Set<string> = new Set(gateOptionsList.map((opt) => opt.id));
    const resolvedContracts = mergeSessionContractMaps(
      resolvedSessionConfig?.contracts,
      this.props.contracts,
      sessionConfig?.contracts,
    );

    const normalizeSelectedGateIds = (value: unknown) =>
      normalizeGateIds(value).filter((gateId: string) => gateIdSet.has(gateId));
    const applyDefaultSelectedGateIds = (value: unknown) => {
      const normalized = normalizeSelectedGateIds(value);
      if (normalized.length) return normalized;
      return defaultGateId ? [defaultGateId] : [];
    };
    const applyStandaloneSelectedGateIds = (value: unknown, touched: unknown) => {
      const normalized = normalizeSelectedGateIds(value);
      if (normalized.length) return normalized;
      if (touched && Array.isArray(value) && normalizeGateIds(value).length === 0) return [];
      return defaultGateId ? [defaultGateId] : [];
    };
    const surveySelectedGateIds = !isStandaloneQuestion ? applyDefaultSelectedGateIds(surveyLockGateIds) : [];

    // JSON preview (only questions; no questionIDs)
    let jsonData: Record<string, unknown> = {};
    if (isStandaloneQuestion) {
      jsonData = {
        questions: renderedQuestions.map((q) => ({
          id: q.id,
          type: q.type,
          prompt: q.prompt,
          options: normalizePayloadQuestionOptions(q.type, q.options),
          singleSelect: resolvePayloadSingleSelect(q.type, q.singleSelect),
          ...questionAnswerSettings(q),
          tags: normalizeTagList(q.tags),
          associatedSurveyId: q.associatedSurveyId || '',
        })),
      };
    } else {
      jsonData = {
        surveyID: this.state.surveyHash,
        title: title,
        documentURLs: safeDocumentUrls,
        questions: renderedQuestions.map((q) => ({
          id: q.id,
          type: q.type,
          prompt: q.prompt,
          options: normalizePayloadQuestionOptions(q.type, q.options),
          singleSelect: resolvePayloadSingleSelect(q.type, q.singleSelect),
          ...questionAnswerSettings(q),
          tags: normalizeTagList(q.tags),
        })),
      };
    }
    // Note: lock-driven encryption is applied at submit-time per survey/question.

    const manualCreationUI = (
      <>
        {!isStandaloneQuestion && (
          <div className={styles.surveyTitleRow}>
            <Input
              className={styles.surveyTitleInput}
              placeholder={tr('Title')}
              data-testid={E2E_TESTIDS.CREATE_TITLE}
              value={title}
              onChange={this.handleTitleChange}
              required={!isStandaloneQuestion}
            />
            {hasSelectableGateOptions ? (
              <div className={styles.surveyTitleLock}>
                <GateMultiSelectLock
                  gateOptions={gateOptions}
                  selectedGateIds={surveySelectedGateIds}
                  onChangeSelectedGateIds={(nextIds: unknown) => {
                    const normalized = normalizeSelectedGateIds(nextIds);
                    this.setState(buildCreateSurveySurveyLockGateIdsPatch(normalized), this.saveToLocalStorage);
                    if (!normalized.length) {
                      this.setState(buildCreateSurveyOpenLockKeyPatch());
                    }
                  }}
                  open={openLockKey === 'survey'}
                  onToggleOpen={(nextOpen: unknown) => {
                    if (nextOpen && surveySelectedGateIds.length === 0 && defaultGateId) {
                      this.setState(buildCreateSurveySurveyLockGateIdsPatch([defaultGateId]), this.saveToLocalStorage);
                    }
                    this.setState(buildCreateSurveyOpenLockKeyPatch(nextOpen ? 'survey' : ''));
                  }}
                  disabled={!hasSelectableGateOptions}
                  showDots={false}
                />
                <FontAwesomeIcon icon={faQuestionCircle} className={styles.tooltip} id="cs-survey-gate-tip" />
                <CETooltip
                  placement="right"
                  trigger="hover focus click"
                  target="cs-survey-gate-tip"
                  className={styles.tooltipBubble}
                >
                  {tr(
                    'Holders of the selected {sbts} can unlock locked content; the session worker operator can read it too.',
                    { sbts: t('sbtsLower') },
                  )}
                </CETooltip>
              </div>
            ) : null}
          </div>
        )}

        {/* Multi Document URL Input Group */}
        {!isStandaloneQuestion && (
          <div className={styles.docUrlSection}>
            <div className={styles.docUrlInputGroup}>
              <Input
                className={styles.docUrlInput}
                placeholder={tr('Source document URL (optional)')}
                value={this.state.docURLInput || ''}
                onChange={this.handleDocURLInputChange}
                onKeyDown={this.handleDocUrlKeyDown}
                aria-invalid={this.state.docURLError ? 'true' : undefined}
                aria-describedby={this.state.docURLError ? docUrlErrorId : undefined}
              />
              <button
                type="button"
                className={styles.addDocUrlButton}
                onClick={this.addDocumentURL}
                disabled={!this.state.docURLInput.trim()}
              >
                <FontAwesomeIcon icon={faPlus} />
              </button>
            </div>
            {this.state.docURLError && (
              <div id={docUrlErrorId} className={styles.inlineValidationError} data-testid="ce-create-doc-url-error">
                {this.state.docURLError}
              </div>
            )}

            {safeDocumentUrls.length > 0 && (
              <div className={styles.documentUrlDisplay}>
                <strong>{tr('Attached Document URL(s):')}</strong>
                <ul>
                  {safeDocumentUrls.map((url: string, idx: number) => (
                    <li key={idx} className={styles.documentUrlItem}>
                      {litStorage.isLitArweaveUrl(url) ? (
                        <span className={styles.documentUrlEncrypted}>{tr('Encrypted doc ({url})', { url })}</span>
                      ) : (
                        <a
                          href={normalizeArweaveUrl(url, { contextLabel: 'create_survey_document_url' })}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {url}
                        </a>
                      )}
                      <span
                        className={styles.removeDocumentUrlButton}
                        onClick={() => this.removeDocumentURL(idx)}
                        title={tr('Remove URL')}
                      >
                        <FontAwesomeIcon icon={faTimes} />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {formValidationError && (
          <div className={styles.inlineValidationError} data-testid="ce-create-validation-error" role="alert">
            {formValidationError}
          </div>
        )}

        {renderedQuestions.map((question, qIndex: number) => {
          const budgetKey = String(question.uiKey || qIndex);
          const budgetOpen = this.state.activeQuadraticBudgetKey === budgetKey;
          const voiceCredits = Number(question.voiceCredits ?? 99);
          const budgetPanelId = `quadratic-budget-panel-${budgetKey}`;
          const questionTags = normalizeTagList(question.tags);
          const aiSourceTags = normalizeTagList(question.aiGeneratedTagsFromSource);
          // Logic to determine if the "Magic Wand" (Generate Tags) button should be visible
          // It hides if tags are already fully populated from AI source
          const hasAiSourceTags = aiSourceTags.length > 0;
          const aiSourceTagsFullyInQuestionTags =
            hasAiSourceTags &&
            aiSourceTags.every((aiTag: string) => questionTags.includes(aiTag)) &&
            questionTags.length === aiSourceTags.length;

          let showGenerateTagsButton = false;
          if (!hasAiSourceTags) {
            showGenerateTagsButton = true;
          } else {
            if (!autoPopulateAiTags && !aiSourceTagsFullyInQuestionTags) {
              showGenerateTagsButton = true;
            }
          }
          if (question.isGeneratingTags) showGenerateTagsButton = true;

          const removeQuestionButton = (
            <Button
              className={styles.removeQuestionButton}
              aria-label={tr('Remove question')}
              onClick={() => this.removeQuestion(qIndex)}
            >
              <FontAwesomeIcon icon={faTimes} />
            </Button>
          );

          const optionsEditor = ['multichoice', 'quadratic'].includes(question.type || '') ? (
            <div className={styles.optionsContainer}>
              {(question.options || []).map((option: string, oIndex: number) => (
                <div key={`option-${question.uiKey || qIndex}-${oIndex}`} className={styles.optionItem}>
                  <AutoGrowTextarea
                    singleLine
                    placeholder={tr('Option {number}', { number: oIndex + 1 })}
                    value={option}
                    onChange={(e: CreateSurveyInputValueEvent) =>
                      this.handleOptionChange(qIndex, oIndex, e.target.value)
                    }
                    className={styles.optionInput}
                  />
                  <Button className={styles.removeOptionButton} onClick={() => this.removeOption(qIndex, oIndex)}>
                    <FontAwesomeIcon icon={faTimes} />
                  </Button>
                </div>
              ))}
              <div className={styles.optionActions}>
                {(question.type === 'quadratic' || (question.options || []).length < 10) && (
                  <Button
                    className={styles.addOptionButton}
                    data-testid={E2E_TESTIDS.CREATE_QUESTION_ADD_OPTION}
                    onClick={() => this.addOption(qIndex)}
                  >
                    <FontAwesomeIcon icon={faPlus} /> {tr('Add Option')}
                  </Button>
                )}
                {question.type === 'quadratic' && (
                  <button
                    type="button"
                    className={styles.creditsToggle}
                    data-testid="ce-quadratic-author-budget-toggle"
                    aria-expanded={budgetOpen}
                    aria-controls={budgetPanelId}
                    onClick={() =>
                      this.setState({
                        activeQuadraticBudgetKey: budgetOpen ? '' : budgetKey,
                        quadraticBudgetSliderMax: Math.max(999, voiceCredits),
                      })
                    }
                  >
                    {tr('Credits: {credits}', { credits: voiceCredits })}
                  </button>
                )}
              </div>
              {question.type === 'quadratic' && budgetOpen && (
                <div id={budgetPanelId} className={styles.creditsPanel}>
                  <label htmlFor={`quadratic-budget-${budgetKey}`}>
                    {tr('Voice credits per respondent for this question')}
                  </label>
                  <div className={styles.creditsSliderRow}>
                    <span aria-hidden="true">1</span>
                    <input
                      id={`quadratic-budget-${budgetKey}`}
                      type="range"
                      min="1"
                      max={this.state.quadraticBudgetSliderMax}
                      step="1"
                      value={voiceCredits}
                      data-testid="ce-quadratic-author-budget"
                      onChange={(event) =>
                        this.handleQuestionChange(qIndex, 'voiceCredits', Number(event.target.value))
                      }
                    />
                    <span aria-hidden="true">{this.state.quadraticBudgetSliderMax}</span>
                  </div>
                  <p>{tr('Votes cost their square; unused credits are allowed.')}</p>
                </div>
              )}
              {/* Single-select limits multichoice answers to one option. */}
              {question.type === 'multichoice' && (
                <div className={styles.singleSelectToggle}>
                  <label className={styles.singleSelectLabel}>
                    <input
                      type="checkbox"
                      data-testid={E2E_TESTIDS.CREATE_QUESTION_SINGLE_SELECT}
                      checked={!!question.singleSelect}
                      onChange={(e: CreateSurveyCheckboxChangeEvent) =>
                        this.handleQuestionChange(qIndex, 'singleSelect', e.target.checked)
                      }
                    />
                    <span>{tr('One Selection Only')}</span>
                    <FontAwesomeIcon
                      icon={faQuestionCircle}
                      className={styles.tooltip}
                      id={`singleSelectTooltip-${question.uiKey || qIndex}`}
                    />
                    <CETooltip
                      placement="right"
                      trigger="hover focus click"
                      target={`singleSelectTooltip-${question.uiKey || qIndex}`}
                      className={styles.tooltipBubble}
                    >
                      {tr('Single-select limits respondents to one option. Multi-select allows multiple choices.')}
                    </CETooltip>
                  </label>
                </div>
              )}
            </div>
          ) : null;

          return (
            <div
              key={question.uiKey || `question-${qIndex}`}
              className={styles.questionContainer}
              data-testid={E2E_TESTIDS.CREATE_QUESTION}
              data-ce-question-index={qIndex}
            >
              <div className={styles.questionHeader}>
                {!this.props.interviewQuestionReview && (
                  <strong className={styles.questionTypeText}>
                    {tr('#{number}: {type} Question', {
                      number: qIndex + 1,
                      type: question.type ? questionTypeHeaderLabel(question.type) : tr('Unknown Type'),
                    })}
                  </strong>
                )}
                <div className={styles.questionHeaderActions}>
                  {(() => {
                    const lockKey = `q-lock:${question.uiKey || qIndex}`;
                    const inheritsSurvey =
                      !isStandaloneQuestion &&
                      (!Object.prototype.hasOwnProperty.call(question || {}, 'lockGateIds') ||
                        question.lockGateIds === null);
                    const selectedGateIds = isStandaloneQuestion
                      ? applyStandaloneSelectedGateIds(question.lockGateIds, question.lockGateIdsTouched)
                      : inheritsSurvey
                        ? surveySelectedGateIds
                        : applyDefaultSelectedGateIds(question.lockGateIds);

                    return hasSelectableGateOptions ? (
                      <>
                        {!isStandaloneQuestion && (
                          <label className={styles.inheritToggle}>
                            <input
                              type="checkbox"
                              checked={inheritsSurvey}
                              onChange={(e: CreateSurveyCheckboxChangeEvent) => {
                                const checked = !!e.target.checked;
                                this.setState((prev: CreateQuestionsAndSurveysState) => {
                                  const updated = Array.isArray(prev.questions) ? [...prev.questions] : [];
                                  const nextQ = { ...(updated[qIndex] || {}) };
                                  if (checked) {
                                    nextQ.lockGateIds = null;
                                  } else {
                                    const base = normalizeSelectedGateIds(prev.surveyLockGateIds);
                                    nextQ.lockGateIds = base.length ? base : defaultGateId ? [defaultGateId] : [];
                                  }
                                  updated[qIndex] = nextQ;
                                  return { questions: updated, openLockKey: '' };
                                }, this.saveToLocalStorage);
                              }}
                            />
                            {tr('inherit')}
                          </label>
                        )}

                        <GateMultiSelectLock
                          gateOptions={gateOptions}
                          selectedGateIds={selectedGateIds}
                          onChangeSelectedGateIds={(nextIds: unknown) => {
                            const normalized = normalizeSelectedGateIds(nextIds);
                            this.setState((prev: CreateQuestionsAndSurveysState) => {
                              const updated = Array.isArray(prev.questions) ? [...prev.questions] : [];
                              const nextQ = { ...(updated[qIndex] || {}) };
                              nextQ.lockGateIds = normalized;
                              nextQ.lockGateIdsTouched = true;
                              updated[qIndex] = nextQ;
                              return {
                                questions: updated,
                                openLockKey: normalized.length ? prev.openLockKey : '',
                              };
                            }, this.saveToLocalStorage);
                          }}
                          open={openLockKey === lockKey}
                          onToggleOpen={(nextOpen: unknown) => {
                            if (nextOpen && selectedGateIds.length === 0 && defaultGateId) {
                              if (!isStandaloneQuestion && inheritsSurvey) {
                                this.setState(
                                  buildCreateSurveySurveyLockGateIdsPatch([defaultGateId]),
                                  this.saveToLocalStorage,
                                );
                              } else {
                                this.setState((prev: CreateQuestionsAndSurveysState) => {
                                  const updated = Array.isArray(prev.questions) ? [...prev.questions] : [];
                                  const nextQ = { ...(updated[qIndex] || {}) };
                                  nextQ.lockGateIds = [defaultGateId];
                                  nextQ.lockGateIdsTouched = true;
                                  updated[qIndex] = nextQ;
                                  return { questions: updated };
                                }, this.saveToLocalStorage);
                              }
                            }
                            this.setState(buildCreateSurveyOpenLockKeyPatch(nextOpen ? lockKey : ''));
                          }}
                          disabled={!hasSelectableGateOptions}
                          showDots={false}
                        />
                      </>
                    ) : null;
                  })()}

                  {!this.props.interviewQuestionReview ? removeQuestionButton : null}
                </div>
              </div>

              {this.props.interviewQuestionReview ? (
                <InterviewSuggestedQuestionPrompt
                  prompt={question.prompt || ''}
                  type={question.type || 'freeform'}
                  options={question.options || []}
                  singleSelect={!!question.singleSelect}
                  scale={question.scale}
                  voiceCredits={voiceCredits}
                  onChange={(value) => this.handleQuestionChange(qIndex, 'prompt', value)}
                  actions={removeQuestionButton}
                  editor={optionsEditor}
                />
              ) : (
                <AutoGrowTextarea
                  innerRef={(el: FocusablePromptElement | null) => {
                    this._promptRefs[question.uiKey] = el;
                  }}
                  className={styles.questionPromptInput}
                  placeholder={tr('Question prompt')}
                  data-testid={E2E_TESTIDS.CREATE_QUESTION_PROMPT}
                  value={question.prompt || ''}
                  onChange={(e: CreateSurveyInputValueEvent) =>
                    this.handleQuestionChange(qIndex, 'prompt', e.target.value)
                  }
                />
              )}

              {!this.props.interviewQuestionReview && optionsEditor}

              <div className={styles.questionMetadata}>
                <div className={styles.tagsManagerContainer}>
                  <div className={styles.tagsContainer}>
                    {questionTags.map((tag: string, tagIndex: number) => (
                      <span key={`${qIndex}-${tagIndex}-${tag}`} className={styles.filterBubble}>
                        {tag}
                        <FontAwesomeIcon
                          icon={faTimes}
                          className={styles.removeIcon}
                          onClick={() => this.removeTagFromQuestion(qIndex, tagIndex)}
                        />
                      </span>
                    ))}

                    {/* Updated Tag Input UX */}
                    {(() => {
                      const tagInputKey = String(question.uiKey || qIndex);
                      const tagInputActive =
                        this.state.activeTagInputKey === tagInputKey || !!(question.currentTagInputValue || '').trim();
                      const activateTagInput = () => {
                        this.setState({ activeTagInputKey: tagInputKey }, () => {
                          this._tagInputRefs[tagInputKey]?.focus?.();
                        });
                      };
                      if (this.props.interviewQuestionReview && !tagInputActive) {
                        return (
                          <button
                            type="button"
                            className={styles.revealTagInputButton}
                            aria-label={tr('Add tag')}
                            title={tr('Add tag')}
                            onClick={activateTagInput}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                activateTagInput();
                              }
                            }}
                          >
                            <FontAwesomeIcon icon={faPlus} />
                          </button>
                        );
                      }
                      return (
                        <div className={`${styles.tagInputGroup} ${tagInputActive ? styles.tagInputGroupActive : ''}`}>
                          <Input
                            innerRef={(el: FocusablePromptElement | null) => {
                              this._tagInputRefs[tagInputKey] = el;
                            }}
                            type="text"
                            placeholder={tr('Add tag')}
                            data-testid={E2E_TESTIDS.CREATE_QUESTION_TAG_INPUT}
                            value={question.currentTagInputValue || ''}
                            onFocus={() => {
                              if (this.props.interviewQuestionReview && this.state.activeTagInputKey !== tagInputKey) {
                                this.setState({ activeTagInputKey: tagInputKey });
                              }
                            }}
                            onBlur={() => {
                              if (this.props.interviewQuestionReview && !(question.currentTagInputValue || '').trim()) {
                                this.setState((state) =>
                                  state.activeTagInputKey === tagInputKey ? { activeTagInputKey: '' } : null,
                                );
                              }
                            }}
                            onChange={(e: CreateSurveyInputValueEvent) =>
                              this.handleCurrentTagInputChange(qIndex, e.target.value)
                            }
                            onKeyDown={(e: CreateSurveyTagInputKeyEvent) => this.handleTagInputKeyDown(qIndex, e)}
                            className={styles.tagInputField}
                          />

                          {/* Checkmark: Only visible when user is typing */}
                          {(question.currentTagInputValue || '').trim() !== '' && (
                            <button
                              type="button"
                              className={styles.addTagButton}
                              data-testid={E2E_TESTIDS.CREATE_QUESTION_ADD_TAG}
                              onClick={() => this.processTagInput(qIndex)}
                              title={tr('Add Tag')}
                            >
                              <FontAwesomeIcon icon={faCheck} />
                            </button>
                          )}

                          {/* Magic Wand: Replaces old generate button, hidden if tags populated */}
                          {showGenerateTagsButton && (
                            <button
                              type="button"
                              className={styles.magicTagButton}
                              onClick={() => this.suggestTagsForQuestion(qIndex)}
                              disabled={question.isGeneratingTags || !question.prompt.trim()}
                              title={
                                !question.prompt.trim()
                                  ? tr('Enter a question prompt to generate tags')
                                  : tr('Generate tags using AI')
                              }
                            >
                              {question.isGeneratingTags ? (
                                <FontAwesomeIcon icon={faSpinner} spin />
                              ) : (
                                <FontAwesomeIcon icon={faMagic} />
                              )}
                            </button>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {/* Visual type selector */}
        {!this.props.interviewQuestionReview && this.renderTypeSelector()}

        {/* Submit Button: only render if at least one question exists */}
        {questions.length > 0 && (
          <>
            {this.wrapSubmitRow(
              <Button
                className={[
                  buildCreateSurveySubmitButtonClassName(styles, isSubmitting, submissionError),
                  this.props.submitClassName,
                ]
                  .filter(Boolean)
                  .join(' ')}
                data-testid={E2E_TESTIDS.CREATE_SUBMIT}
                onClick={
                  !isPureWorkerCanonicalAuthoring &&
                  this.state.needsNetworkSwitch &&
                  this.props.provider === 'wagmi' &&
                  this.props.loginComplete
                    ? this.switchToCorrectNetwork
                    : this.handleSubmitButtonClick
                }
                disabled={
                  isSubmitting ||
                  (!isPureWorkerCanonicalAuthoring &&
                  this.state.needsNetworkSwitch &&
                  this.props.provider === 'wagmi' &&
                  this.props.loginComplete
                    ? false
                    : submissionError
                      ? false
                      : (!isStandaloneQuestion && !title.trim()) ||
                        renderedQuestions.some((q) => q.isGeneratingTags) ||
                        Boolean(this.props.submitDisabled))
                }
                aria-busy={isSubmitting ? 'true' : 'false'}
                title={submissionError ? tr('Click to copy error') : undefined}
              >
                {isSubmitting && (
                  <span
                    className={styles.buttonProgressFill}
                    style={resolveCreateSurveyProgressFillStyle(progress)}
                    aria-hidden="true"
                  />
                )}
                <span className={styles.buttonContent}>
                  {isSubmitting ? (
                    <>
                      <FontAwesomeIcon icon={faSpinner} spin style={CREATE_SURVEY_SUBMIT_ICON_STYLE} />
                      {tr('Submitting...')}
                    </>
                  ) : submissionError ? (
                    <>
                      <FontAwesomeIcon icon={faExclamationCircle} style={CREATE_SURVEY_SUBMIT_ICON_STYLE} />
                      {submissionError}
                      <span className={styles.copyHint}>{tr(' — click to copy')}</span>
                    </>
                  ) : !isPureWorkerCanonicalAuthoring &&
                    this.state.needsNetworkSwitch &&
                    this.props.provider === 'wagmi' &&
                    this.props.loginComplete ? (
                    tr('Switch to correct network → Submit')
                  ) : isStandaloneQuestion ? (
                    this.props.questionSubmitLabel || tr('Create Questions')
                  ) : (
                    tr('Create Survey')
                  )}
                </span>
              </Button>,
            )}

            {/* Progress Indicator: Only visible during/after submission steps */}
            {(isSubmitting || this.state.showSubmitSteps) && (
              <div className={styles.progressIndicator}>
                <div className={buildCreateSurveyProgressStepClassName(styles, submitStep, 1)}>
                  <FontAwesomeIcon
                    icon={submitStep === 1 ? faSpinner : submitStep > 1 ? faCheck : faExclamationCircle}
                    spin={submitStep === 1}
                  />
                  <span>{isWorkerCanonicalAuthoring ? tr('Store in session') : tr('Upload Arweave')}</span>
                </div>
                <div className={buildCreateSurveyProgressStepClassName(styles, submitStep, 2)}>
                  <FontAwesomeIcon
                    icon={submitStep === 2 ? faSpinner : submitStep > 2 ? faCheck : faExclamationCircle}
                    spin={submitStep === 2}
                  />
                  <span>
                    {isWorkerCanonicalAuthoring
                      ? isStandaloneQuestion
                        ? tr('Update question index')
                        : tr('Update survey index')
                      : tr('Submit Contract')}
                  </span>
                </div>
                <div className={buildCreateSurveyProgressStepClassName(styles, submitStep, 3)}>
                  <FontAwesomeIcon icon={submitStep === 3 ? faCheck : faExclamationCircle} />
                  <span>{tr('Done')}</span>
                </div>
              </div>
            )}
          </>
        )}

        {submissionError && !isSubmitting && (
          <div className={styles.errorMessage} ref={this.submissionErrorRef}>
            {tr('Error: {message}', { message: submissionError })}
          </div>
        )}

        {questionsAddedSuccessfully && (
          <div className={styles.surveySubmissionConfirmation} data-testid={E2E_TESTIDS.CREATE_SUCCESS}>
            <h3>{tr('Questions Added Successfully!')}</h3>
            {uploadedQuestions && uploadedQuestions.length > 0 && (
              <div className={styles.uploadedQuestionsList} data-testid={E2E_TESTIDS.CREATE_UPLOADED_QUESTIONS}>
                <h4>{tr('Uploaded Questions:')}</h4>
                <ul>
                  {uploadedQuestionEntries.map((entry, index: number) => {
                    const { questionId } = entry;
                    const arweaveTxId = getLegacyArweaveTxId(entry);
                    const idL = String(questionId).toLowerCase();
                    const bookmarked = this.state.bookmarkedQuestionsSet.has(idL);
                    const sessionSlug = this.getActiveSessionSlug();
                    const shortId = `${questionId.substring(0, 10)}...${questionId.substring(questionId.length - 8)}`;
                    const prompt = this.state.uploadedQuestionPrompts?.[idL] || '';
                    return (
                      <li
                        key={`uploaded-${questionId}-${index}`}
                        className={styles.uploadedQuestionItem}
                        data-testid={E2E_TESTIDS.CREATE_UPLOADED_QUESTION}
                        data-ce-question-id={String(questionId || '')
                          .trim()
                          .toLowerCase()}
                      >
                        {/* The question text tells uploads apart; the ID stays beneath it. */}
                        <span className={styles.uploadedQuestionLabel}>
                          <a href={`${window.location.origin}${buildQuestionRoutePath(questionId, { sessionSlug })}`}>
                            {prompt || shortId}
                          </a>
                          {prompt ? <span className={styles.uploadedQuestionId}>{shortId}</span> : null}
                        </span>
                        {arweaveTxId && (
                          <a
                            href={normalizeArweaveUrl(arweaveTxId, { contextLabel: 'create_survey_question_link' })}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={tr('View on Arweave')}
                            style={CREATE_SURVEY_UPLOADED_QUESTION_LINK_STYLE}
                          >
                            <FontAwesomeIcon icon={faExternalLinkAlt} size="sm" />
                          </a>
                        )}
                        <Button
                          className={styles.copyQuestionIdButton}
                          onClick={() => this.copyQuestionIdToClipboard(questionId)}
                          title={tr('Copy Question ID')}
                          size="sm"
                          color="link"
                          style={CREATE_SURVEY_SMALL_ICON_BUTTON_STYLE}
                        >
                          <FontAwesomeIcon icon={faClipboard} />
                        </Button>
                        <Button
                          className={styles.bookmarkQuestionButton}
                          onClick={() => this.bookmarkQuestion(questionId)}
                          title={tr('Bookmark Question ID')}
                          size="sm"
                          color="link"
                          style={CREATE_SURVEY_SMALL_ICON_BUTTON_STYLE}
                        >
                          <FontAwesomeIcon
                            icon={faBookmark}
                            style={resolveCreateSurveyQuestionBookmarkStyle(bookmarked)}
                          />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}

        {surveyAddedSuccessfully && surveyIDForDisplay && (
          <div className={styles.surveySubmissionConfirmation} data-testid={E2E_TESTIDS.CREATE_SUCCESS}>
            <h3>{tr('Survey Created')}</h3>

            <div className={styles.successActionsRow}>
              <button
                type="button"
                className={styles.actionBtn}
                onClick={() => this.copySurveyLinkToClipboard(surveyIDForDisplay)}
                title={tr('Copy Link to Survey Page')}
              >
                <FontAwesomeIcon
                  icon={this.state.copySurveyLinkSuccess ? faCheck : faClipboard}
                  style={CREATE_SURVEY_ACTION_ICON_STYLE}
                />
                {tr('Copy Link')}
              </button>

              <a
                href={`/survey/${surveyIDForDisplay}${this.getActiveSessionSlug() ? `?session=${encodeURIComponent(this.getActiveSessionSlug())}` : ''}`}
                target="_blank"
                rel="noopener noreferrer"
                className={buildCreateSurveyActionLinkClassName(styles)}
                title={tr('Open Survey Page in New Tab')}
              >
                <FontAwesomeIcon icon={faExternalLinkAlt} />
                {tr('View Survey')}
              </a>

              {lastSubmittedSurveyArweaveTxId && (
                <a
                  href={normalizeArweaveUrl(lastSubmittedSurveyArweaveTxId, { contextLabel: 'create_survey_link' })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buildCreateSurveyActionLinkClassName(styles)}
                  title={tr('View on Arweave')}
                >
                  <FontAwesomeIcon icon={faExternalLinkAlt} />
                  {/* i18n-ignore: brand name */}
                  Arweave
                </a>
              )}

              <button
                type="button"
                onClick={() => this.bookmarkSurvey(surveyIDForDisplay)}
                className={styles.actionBtn}
                title={tr('Bookmark Survey')}
              >
                <FontAwesomeIcon
                  icon={faBookmark}
                  style={resolveCreateSurveyBookmarkSurveyStyle(
                    this.state.bookmarkedSurveysSet.has(String(surveyIDForDisplay).toLowerCase()),
                  )}
                />
                {tr('Bookmark')}
              </button>

              <button
                type="button"
                onClick={() => this.copySurveyIdToClipboard(surveyIDForDisplay)}
                className={styles.actionBtn}
                title={tr('Copy Survey ID')}
              >
                <FontAwesomeIcon icon={this.state.copySurveyIdSuccess ? faCheck : faClipboard} />
                {this.state.copySurveyIdSuccess ? tr('Copied!') : tr('Copy ID')}
              </button>
            </div>
          </div>
        )}

        {/* Developer views, folded away until someone asks for them. */}
        <details className={styles.developerDetails}>
          <summary>{tr('JSON and AI prompt')}</summary>
          {/* JSON preview area */}
          {showJson && (
            <JsonPanel
              as="pre"
              onCopy={(event) => this.copyJsonPreview(jsonData, event.currentTarget.nextElementSibling)}
              copied={this.state.copyJsonSuccess}
              copyTitle={tr('Copy JSON')}
            >
              {JSON.stringify(jsonData, null, 2)}
            </JsonPanel>
          )}

          {/* Shared toolbar */}
          <JsonButtonRow align="end" className={styles.jsonPromptBar}>
            <JsonToggleButton
              label={showJson ? tr('Hide JSON') : tr('Show JSON')}
              active={showJson}
              onClick={this.toggleShowJson}
            />
            <JsonToggleButton
              label={this.state.showAIPrompt ? tr('Hide AI Prompt') : tr('Show AI Prompt')}
              active={this.state.showAIPrompt}
              onClick={this.toggleAIPrompt}
              icon={this.state.showAIPrompt ? faCaretUp : faCaretDown}
            />
          </JsonButtonRow>

          {/* AI Prompt panel */}
          {this.state.showAIPrompt && (
            <div className={styles.aiPromptWrapper}>
              <button
                type="button"
                className={buildCreateSurveyAiPromptCopyClassName(styles, this.state.aiPromptCopySuccess)}
                onClick={this.copyAIPromptToClipboard}
                title={tr('Copy prompt')}
              >
                <FontAwesomeIcon icon={this.state.aiPromptCopySuccess ? faCheck : faClipboard} />
              </button>

              <div className={styles.aiPromptHeader}>
                <strong>{tr('AI Prompt — {model}', { model: this.state.aiPromptModelLabel })}</strong>
              </div>

              <div className={styles.aiPromptMeta}>
                {tr('Variables: ')}
                <PromptStandInList prompt={this.state.aiPromptText || ''} className={styles.aiVar} />
              </div>

              <div className={styles.jsonDisplayWrapper}>
                <pre className={styles.jsonDisplay}>
                  <PromptText
                    prompt={this.state.aiPromptText || tr('(Prompt not available)')}
                    className={styles.aiVar}
                  />
                </pre>
              </div>
            </div>
          )}
        </details>
      </>
    );

    return (
      <div
        className={`${buildCreateSurveyContainerClassName(styles, this.props.miniaturized)} ${this.props.interviewQuestionReview ? styles.interviewQuestionReview : ''}`}
        data-testid={E2E_TESTIDS.CREATE_PANEL}
      >
        {this.state.draftSaveFailed && (
          <div className={styles.draftSaveNotice} data-testid={E2E_TESTIDS.CREATE_DRAFT_SAVE_NOTICE} role="alert">
            <p>{tr('Draft could not be saved in this browser.')}</p>
            <div className={styles.draftSaveActions}>
              <button
                type="button"
                className={styles.draftSaveAction}
                onClick={() => this.saveToLocalStorage({ immediate: true, overwrite: true })}
              >
                {tr('Retry')}
              </button>
              <button type="button" className={styles.draftSaveAction} onClick={this.copyUnfinishedSurveyDraft}>
                {tr('Copy draft')}
              </button>
            </div>
          </div>
        )}
        {/* Header: Survey/Questions toggle + single context-aware mode switch */}
        {!this.props.interviewQuestionReview && (
          <div className={styles.modeHeader}>
            {showModeToggle && (
              <div className={styles.modeToggle}>
                <Label className={styles.toggleLabel}> {tr('Survey')}</Label>
                <div className={styles.toggleSwitch} onClick={this.toggleStandaloneQuestion}>
                  <div className={styles.toggleKnob} style={resolveCreateSurveyToggleKnobStyle(isStandaloneQuestion)} />
                </div>
                <Label className={styles.toggleLabel} style={CREATE_SURVEY_TRAILING_TOGGLE_LABEL_STYLE}>
                  {tr('Questions')}
                </Label>
              </div>
            )}

            {!this.props.miniaturized && !this.props.preformedQuestions && (
              <Button
                className={styles.modeSwitchButton}
                data-testid={E2E_TESTIDS.CREATE_MODE_SWITCH}
                onClick={this.toggleAutoTool}
                color="secondary"
                outline
              >
                <FontAwesomeIcon icon={showAutoTool ? faPenNib : faMagic} style={CREATE_SURVEY_HEADER_ICON_STYLE} />
                {showAutoTool ? tr('Manual') : tr('from URL / Content')}
              </Button>
            )}

            {/* Clear Form Button */}
            {!this.props.preformedQuestions &&
              !this.state.showAutoTool &&
              (this.state.questions.length > 0 || this.state.title.trim() !== '') && (
                <button
                  type="button"
                  className={styles.clearFormButton}
                  data-testid={E2E_TESTIDS.CREATE_CLEAR}
                  onClick={this.handleClearForm}
                  title={tr('Clear entire form')}
                  style={CREATE_SURVEY_CLEAR_FORM_BUTTON_STYLE}
                >
                  <FontAwesomeIcon icon={faEraser} style={CREATE_SURVEY_HEADER_ICON_STYLE} />
                  {tr('Clear')}
                </button>
              )}
          </div>
        )}

        {this.state.showAutoTool && !this.props.miniaturized && !this.props.preformedQuestions ? (
          <div style={CREATE_SURVEY_AUTO_TOOL_PANEL_STYLE}>
            <AudioSurveyGenerator
              minified={true}
              hideEncryption={true}
              provider={this.props.provider}
              network={this.props.network}
              account={this.props.account}
              loginComplete={this.props.loginComplete}
              toggleLoginModal={this.props.toggleLoginModal}
              defaultTags={this.props.defaultTags || []}
              onQuestionsGenerated={this.handleAutoQuestionsGenerated}
              sessionConfig={resolvedSessionConfig}
              contracts={resolvedContracts}
              activeSessionSlug={this.getActiveSessionSlug()}
              litHooks={this.props.litHooks}
            />
          </div>
        ) : (
          manualCreationUI
        )}
        <CEConfirmDialog
          isOpen={!!this.state.showClearFormConfirm}
          title={tr('Clear form?')}
          body={tr('This removes the unsaved survey or question draft from this browser.')}
          confirmLabel={tr('Clear')}
          cancelLabel={tr('Keep editing')}
          danger
          onCancel={this.cancelClearForm}
          onConfirm={this.confirmClearForm}
          testId="ce-survey-clear-confirm"
        />
      </div>
    );
  }
}

export default CreateQuestionsAndSurveys;

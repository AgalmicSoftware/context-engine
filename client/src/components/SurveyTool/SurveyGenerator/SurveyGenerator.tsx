/** @file SurveyGenerator.tsx */
import React, { Suspense, useState, useEffect, useRef, useMemo } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faSpinner,
  faCog,
  faCaretDown,
  faCaretUp,
  faLock,
  faClipboard,
  faCheck,
  faPlus,
  faSquare,
  faCheckSquare,
  faImage,
  faExclamationCircle,
} from '@fortawesome/free-solid-svg-icons';
import { Input, Button, FormGroup, Label } from 'reactstrap';
import styles from './AudioSurveyGenerator.module.scss';

import {
  callAI,
  transcribeAudio,
  generateAudioDiscussionSummary,
  uploadMarkdownSummaryToArweave,
  processAdditionalSources,
  fetchContentFromURL,
  analyzePhotoForQuestionGeneration,
} from '../../../utilities/ai/aiClient.js';
import { getEffectiveAiConfig } from '../../../utilities/ai/aiSettings.js';
import { getAllSessionSlugs, getSessionConfigBySlug } from '../../../utilities/web3/chainGateway.js';
import { PromptStandInList, PromptText } from '../../Shared/AiPromptStandIns';
import AudioInput from '../../Shared/AudioInput/AudioInput';
import CompactImageChooser from '../../Shared/CompactImageChooser';
import { readCompactImageClipboard } from '../../Shared/compactImageClipboard.js';
import SBTSelector from '../../SBTs/SBTSelector';
import DocumentLibraryPanel from '../../DocumentLibrary/DocumentLibraryPanel';
import { hasSessionDocumentScope } from '../../DocumentLibrary/documentLibraryCapabilityRouting';
import SessionChipSelector from '../../Shared/SessionChipSelector';
import WorkerCanonicalSessionBootstrapBoundary from '../../Sessions/WorkerCanonicalSessionBootstrapBoundary';
import { useContextSessionConfig } from './useContextSessionConfig';

import { GENERATED_QUESTIONS_RESPONSE_FORMAT, seedGenPrompt } from '../../../prompts/seedGenPrompt.js';
import {
  buildSbtAccessControlConditions,
  getGlobalLitHooks,
  resolveLitChain,
} from '../../../utilities/crypto/litProtocol.js';
import {
  buildDocLibraryCommonTags,
  buildDocLibraryRoleTags,
  buildDocLibrarySessionTags,
  DOC_LIBRARY_DOC_ROLES,
  mergeTags,
  normalizeSessionIdHex,
} from '../../../utilities/docLibrary/tags.js';
import {
  buildSessionDocLibraryViewerUrl,
  resolveDocUploadsGate,
  uploadDocLibraryFile,
  uploadDocLibraryUrlRecord,
} from '../../../utilities/docLibrary/uploads.js';
import { useSessionContextPrompt } from '../../../utilities/docLibrary/useSessionContextSources';
import {
  resolveSponsoredGateStateForResource,
  getGateSbtAddresses,
  normalizeGateMode,
  SPONSORED_GATE_STATES,
} from '../../../utilities/web3/sponsoredAccess.js';
import { resolveEncryptionGate } from '../../../utilities/crypto/encryptionGates.js';
import {
  requiresLitForSessionStorage,
  usesCloudflareSessionStorage,
} from '../../../utilities/storage/sessionStorageConfig.js';
import { STORAGE_BACKENDS } from '../../../utilities/storage/storageRefs.js';
import {
  mergeSessionContractMaps,
  normalizeSessionSlug,
  resolveSessionConfigAliases,
} from '../../../utilities/session/sessionNaming.js';
import type {
  SessionConfig as SurveyGeneratorSessionConfig,
  UnknownRecord,
} from '../../../utilities/session/sessionTypes';
import { createLogger } from 'utilities/logging.js';
import { toStr } from '../../../utilities/shared/primitives.js';
import { generateQuestionId as generateSharedQuestionId } from '../../../utilities/shared/questionUtils.mjs';
import { notify } from '../../../utilities/ui/notify.js';
import { copyText, selectText } from '../../../utilities/ui/copyText';
import { fetchImageFromURL } from '../../../utilities/ui/imageFetchClient.js';
import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import {
  MAX_QUESTION_COUNT,
  MIN_QUESTION_COUNT,
  PHOTO_ANALYSIS_STATUS_LABELS,
  SURVEY_GENERATOR_AI_PROMPT_ICON_STYLE,
  SURVEY_GENERATOR_ERROR_STYLE,
  SURVEY_GENERATOR_TEXT_INPUT_STYLE,
  SUPPORTED_SOURCE_UPLOAD_ACCEPT,
  buildAdditionalSourceId,
  buildEffectiveAdditionalSourceList,
  buildGeneratedSurveyStatements,
  buildPhotoAnalysisFilename,
  buildPhotoAnalysisMarkdown,
  buildQueuedPhotoSourceBatch,
  buildQueuedUploadedSourceBatch,
  buildSingleGenerationPrompt,
  buildSurveyGeneratorDocSaveAudienceOptionClassName,
  buildSurveyGeneratorAiPromptCopyClassName,
  buildSurveyGeneratorPhotoStatusChipClassName,
  buildSurveyGeneratorPhotoStatusToggleClassName,
  buildSurveyGeneratorTranscriptToggleClassName,
  buildSurveyGeneratorTypeButtonClassName,
  buildSurveyGeneratorTypePillClassName,
  buildUnsupportedPhotoMessage,
  buildUnsupportedSourceMessage,
  buildPhotoPreviewUrl,
  clampQuestionCount,
  getSelectedQuestionTypes,
  formatAiPromptModelLabel,
  getSurveyGeneratorErrorMessage,
  getPhotoStatusLabel,
  hasDatabaseToolInputContent,
  isLikelyImageUrl,
  isSingleHttpUrlInput,
  renameFileForLibraryUpload,
  revokePhotoPreviewUrl,
} from './surveyGeneratorHelpers';
import type {
  GeneratedAiQuestionPayload,
  GeneratedSurveyStatement,
  GenerationPromptOverrides,
  QuestionTypeSelection,
  QueuedFileSource,
  QueuedPhotoSource,
  QueuedUrlSource,
  SourceFileLike,
} from './surveyGeneratorHelpers';
import { readCurrentWorkerHint } from '../../../utilities/ui/currentWorkerHint';
import { tr, trPlural } from '../../../utilities/i18n/translate';

export { hasDatabaseToolInputContent, isSingleHttpUrlInput } from './surveyGeneratorHelpers';

const cacheLog = createLogger('cache');
const DEFAULT_QUESTION_COUNT = 10;
const QUESTION_COUNT_STEP = 5;
const CONTEXT_SAVE_LOGIN_REQUIRED_CODE = 'context_save_login_required';
const generateSurveyGeneratorQuestionId = (
  type: string,
  prompt: string,
  options: string[] = [],
  singleSelect = false,
  voiceCredits = 99,
): string => {
  return generateSharedQuestionId(type, prompt, options, singleSelect, voiceCredits);
};
type SurveyGeneratorQuestionTypeKey = 'binary' | 'multichoice' | 'rating' | 'freeform' | 'quadratic';
type SurveyGeneratorGateMode = 'any' | 'all';
type SurveyGeneratorNetwork = UnknownRecord & {
  id?: string | number | null;
};
type SurveyGeneratorLitHooks = UnknownRecord & {
  getKey?: (...args: unknown[]) => unknown;
  saveKey?: (...args: unknown[]) => Promise<unknown>;
  litNetwork?: string;
  connectTimeout?: unknown;
  providerLike?: unknown;
  resourceAbilityRequests?: unknown;
};
type SurveyGeneratorProps = UnknownRecord & {
  provider?: unknown;
  network?: SurveyGeneratorNetwork | null;
  account?: string;
  loginComplete?: boolean;
  toggleLoginModal?: (open?: boolean) => void;
  minified?: boolean;
  defaultTags?: string | Array<string | null | undefined | false | ''> | null;
  onQuestionsGenerated?: (statements: GeneratedSurveyStatement[], docs: string[], surveyTitle: string) => void;
  hideEncryption?: boolean;
  sessionConfig?: UnknownRecord | null;
  activeSessionSlug?: string;
  contracts?: unknown;
  explorerMode?: string;
  sessionOverrideSlug?: string | null;
  sessionOverrideTouched?: boolean;
  hideInternalSessionSelector?: boolean;
  litHooks?: unknown;
};
type SurveyGeneratorDocSaveEncryption = {
  enabled: boolean;
  recipientType?: string;
  mode?: string;
  selfRecipient?: boolean;
  saveKey?: unknown;
  accessControlConditions?: unknown;
  litChain?: unknown;
  chainId?: unknown;
  litNetwork?: unknown;
  connectTimeout?: unknown;
  providerLike?: unknown;
  resourceAbilityRequests?: unknown;
  contextLabel?: string;
};
type SurveyGeneratorSbtSelection = {
  address?: string;
  name?: string;
  [key: string]: unknown;
};
type SurveyGeneratorSessionOption = {
  key: string;
  slug: string;
  label: string;
  selected: boolean;
  general: boolean;
  primary: boolean;
  chipTestId: string;
};
type SurveyGeneratorPhotoStatus = keyof typeof PHOTO_ANALYSIS_STATUS_LABELS;
type SurveyGeneratorPhotoSource = Omit<
  QueuedPhotoSource<SourceFileLike>,
  'analysisStatus' | 'analysisError' | 'analysisText' | 'analysisExpanded'
> & {
  analysisStatus?: SurveyGeneratorPhotoStatus;
  analysisError?: string;
  analysisText?: string;
  analysisExpanded?: boolean;
};
type SurveyGeneratorFileSource = QueuedFileSource<SourceFileLike>;
type SurveyGeneratorAdditionalSource = SurveyGeneratorFileSource | SurveyGeneratorPhotoSource | QueuedUrlSource;
type SurveyGeneratorNonPhotoSource = Exclude<SurveyGeneratorAdditionalSource, SurveyGeneratorPhotoSource>;
type SurveyGeneratorAdditionalSourcesResult = {
  effectiveSources: SurveyGeneratorAdditionalSource[];
  queuedAdditionalSources: SurveyGeneratorAdditionalSource[];
};
type PhotoAnalysisBySourceId = Map<string, string>;
type UploadedSourceDocRef = {
  sourceId: string;
  viewerUrls: string[];
};
type DocLibraryUploadResult = {
  txId?: string;
  url?: string;
  storage?: string;
  kind?: string;
  [key: string]: unknown;
};
type DocLibraryUploadArgsBase = {
  sessionSlug?: string;
  sessionConfig?: unknown;
  account?: unknown;
  providerLike?: unknown;
  chainId?: unknown;
  tags?: unknown;
  encryption?: SurveyGeneratorDocSaveEncryption | null;
};
type DocLibraryFileUploadArgs = DocLibraryUploadArgsBase & {
  file?: unknown;
};
type DocLibraryUrlRecordUploadArgs = DocLibraryUploadArgsBase & {
  url?: unknown;
  title?: unknown;
};
type BuildSessionDocLibraryViewerUrlArgs = {
  sessionToken?: unknown;
  txId?: unknown;
  storage?: unknown;
  kind?: unknown;
  name?: unknown;
  workerOrigin?: unknown;
};
type GetEffectiveAiConfigArgs = {
  sessionSlug?: unknown;
  sessionConfig?: unknown;
  context?: unknown;
  resolveSecrets?: boolean;
};
type EffectiveAiConfig = {
  provider?: unknown;
  model?: unknown;
  [key: string]: unknown;
};
const uploadDocLibraryFileForGenerator = uploadDocLibraryFile as (
  args?: DocLibraryFileUploadArgs,
) => Promise<DocLibraryUploadResult>;
const uploadDocLibraryUrlRecordForGenerator = uploadDocLibraryUrlRecord as (
  args?: DocLibraryUrlRecordUploadArgs,
) => Promise<DocLibraryUploadResult>;
const buildSessionDocLibraryViewerUrlForGenerator = buildSessionDocLibraryViewerUrl as (
  args?: BuildSessionDocLibraryViewerUrlArgs,
) => string;
const getEffectiveAiConfigForGenerator = getEffectiveAiConfig as (
  args?: GetEffectiveAiConfigArgs,
) => Promise<EffectiveAiConfig>;
type UploadSourcesToDocLibraryArgs = {
  sources?: SurveyGeneratorAdditionalSource[];
  photoAnalysisBySourceId?: PhotoAnalysisBySourceId;
  includePhotoAnalysis?: boolean;
  titleOverride?: string;
};
type SurveyGeneratorAdditionalSourcePatch =
  | Partial<SurveyGeneratorAdditionalSource>
  | ((source: SurveyGeneratorAdditionalSource) => Partial<SurveyGeneratorAdditionalSource>);
type QueuedPhotoPreviewProps = {
  file?: unknown;
  photoName?: unknown;
  sourceId?: unknown;
};

const asSurveyGeneratorPlainRecord = (value: unknown): UnknownRecord | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : null;

function QueuedPhotoPreview({ file, photoName, sourceId }: QueuedPhotoPreviewProps) {
  const [previewSrc] = useState<string>(() => buildPhotoPreviewUrl(file));

  useEffect(() => {
    return () => {
      revokePhotoPreviewUrl(previewSrc);
    };
  }, [previewSrc]);

  if (!previewSrc) {
    return (
      <div
        className={styles.photoPreviewFallback}
        aria-hidden="true"
        data-testid={E2E_TESTIDS.DATABASE_PHOTO_SOURCE_PREVIEW}
        data-ce-source-id={sourceId}
      >
        <FontAwesomeIcon icon={faImage} />
      </div>
    );
  }

  return (
    <img
      src={previewSrc}
      alt={tr('{name} preview', { name: String(photoName || tr('Uploaded photo')) })}
      className={styles.photoPreviewImage}
      data-testid={E2E_TESTIDS.DATABASE_PHOTO_SOURCE_PREVIEW}
      data-ce-source-id={sourceId}
    />
  );
}

// CreateQuestionsAndSurveys embeds this generator, so load it lazily instead of
// importing it back; it is only needed once questions have been generated.
const LazyCreateQuestionsAndSurveys = React.lazy(() => import('../CreateQuestionsAndSurveys'));

const GENERATOR_CONTEXT_CHARS = 20_000;

// Upload receipts survive a later generation failure. A failed upload itself must be retryable.
function saveOnce<T>(uploads: Map<string, Promise<T>>, key: string, upload: () => Promise<T>): Promise<T> {
  const cached = uploads.get(key);
  if (cached) return cached;
  const request = upload().catch((error) => {
    if (uploads.get(key) === request) uploads.delete(key);
    throw error;
  });
  uploads.set(key, request);
  return request;
}

export default function AudioSurveyGenerator(rawProps: SurveyGeneratorProps = {} as SurveyGeneratorProps) {
  const {
    provider,
    network,
    account,
    loginComplete,
    toggleLoginModal,
    minified = false,
    defaultTags,
    onQuestionsGenerated,
    hideEncryption = true,
    sessionConfig,
    activeSessionSlug,
    contracts,
    explorerMode = 'add',
    sessionOverrideSlug,
    sessionOverrideTouched,
    hideInternalSessionSelector,
    litHooks: scopedLitHooks,
  } = rawProps;
  // UI Modes
  const [transcriptMode, setTranscriptMode] = useState(false);
  // Off by default: an Arweave upload is public and permanent.
  const [uploadSummaryToArweave, setUploadSummaryToArweave] = useState(false);
  const [encryptSummary, setEncryptSummary] = useState(false);

  // Input States
  const [pastedText, setPastedText] = useState('');
  const [textEncrypted, setTextEncrypted] = useState(false);

  // Audio specific
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [isTranscribing, setIsTranscribing] = useState(false);

  // AI Prompt Panel State
  const [showAIPrompt, setShowAIPrompt] = useState(false);
  const [aiPromptText, setAiPromptText] = useState('');
  const [aiPromptLoaded, setAiPromptLoaded] = useState(false);
  const [aiPromptCopySuccess, setAiPromptCopySuccess] = useState(false);
  const [aiPromptModelLabel, setAiPromptModelLabel] = useState(tr('Configured model'));

  const [questionTypes, setQuestionTypes] = useState<QuestionTypeSelection>({
    // defaults
    binary: true,
    multichoice: true,
    quadratic: false,
    rating: false,
    freeform: false,
  });
  const selectedQuestionTypes = getSelectedQuestionTypes(questionTypes);
  const questionTypeHintId = React.useId();
  const [count, setCount] = useState(DEFAULT_QUESTION_COUNT);

  const [loading, setLoading] = useState(false);
  const [activeAction, setActiveAction] = useState('');
  const [error, setError] = useState('');
  // The AI wrote no questions: the source supported none, which is a result rather than an error.
  const [noneFound, setNoneFound] = useState(false);
  const [sourceWarnings, setSourceWarnings] = useState<string[]>([]);
  // Files rejected at selection, repeated by the next Generate only while the source list stays the same.
  const selectionWarningsRef = React.useRef<string[]>([]);
  const [waitingSeconds, setWaitingSeconds] = useState(0);
  const waitTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const [surveyTitle, setSurveyTitle] = useState('');
  const [statementsToUpload, setStatementsToUpload] = useState<GeneratedSurveyStatement[]>([]);
  const [authoringSession, setAuthoringSession] = useState<{
    key: string;
    slug: string;
    config: SurveyGeneratorSessionConfig;
  } | null>(null);
  const [authoringGeneration, setAuthoringGeneration] = useState(0);
  const draftEditedRef = React.useRef(false);
  const [documentURLs, setDocumentURLs] = useState<string[]>([]);

  // AUDIO summary-first flow state

  const [showSessionSelector, setShowSessionSelector] = useState(false);
  const [localSessionOverrideSlug, setLocalSessionOverrideSlug] = useState<string | null>(null);
  const [localSessionOverrideTouched, setLocalSessionOverrideTouched] = useState(false);
  const hasControlledSessionOverride =
    Object.prototype.hasOwnProperty.call(rawProps, 'sessionOverrideSlug') ||
    Object.prototype.hasOwnProperty.call(rawProps, 'sessionOverrideTouched') ||
    Object.prototype.hasOwnProperty.call(rawProps, 'hideInternalSessionSelector');

  // Multi-source State
  const [additionalSources, setAdditionalSources] = useState<SurveyGeneratorAdditionalSource[]>([]);
  const [additionalUrlInput, setAdditionalUrlInput] = useState('');
  const imagePickerInputRef = useRef<HTMLInputElement | null>(null);
  const additionalSourceIdRef = useRef(0);
  const sourceUploads = useRef(new Map<string, Promise<DocLibraryUploadResult>>());
  const summaryUploads = useRef(new Map<string, ReturnType<typeof uploadMarkdownSummaryToArweave>>());
  const [saveExtraSourcesToDocLibrary, setSaveExtraSourcesToDocLibrary] = useState(false);
  const [saveDocAudience, setSaveDocAudience] = useState('self');
  const [showSaveDocAudienceMenu, setShowSaveDocAudienceMenu] = useState(false);
  const [analyzeBeforeLibraryUpload, setAnalyzeBeforeLibraryUpload] = useState(true);
  const getActiveLitHooks = React.useCallback(
    (): SurveyGeneratorLitHooks | null =>
      (scopedLitHooks && typeof scopedLitHooks === 'object' ? (scopedLitHooks as SurveyGeneratorLitHooks) : null) ||
      (getGlobalLitHooks() as SurveyGeneratorLitHooks | null),
    [scopedLitHooks],
  );
  const [imagePickerStatusText, setImagePickerStatusText] = useState('');
  const [imagePickerStatusTone, setImagePickerStatusTone] = useState<'default' | 'loading' | 'error'>('default');

  const [summaryGateSBTs, setSummaryGateSBTs] = useState<SurveyGeneratorSbtSelection[]>([]);
  const [summaryGateMode, setSummaryGateMode] = useState<SurveyGeneratorGateMode>('any');
  const lastSummaryGateKeyRef = useRef('');
  const controlledSessionTouched = Boolean(sessionOverrideTouched);

  const effectiveSessionSlugInput = useMemo(
    () =>
      hasControlledSessionOverride
        ? controlledSessionTouched
          ? normalizeSessionSlug(sessionOverrideSlug || '')
          : activeSessionSlug
        : localSessionOverrideTouched
          ? normalizeSessionSlug(localSessionOverrideSlug || '')
          : activeSessionSlug,
    [
      activeSessionSlug,
      controlledSessionTouched,
      hasControlledSessionOverride,
      localSessionOverrideSlug,
      localSessionOverrideTouched,
      sessionOverrideSlug,
    ],
  );
  const effectiveSessionConfigInput = useMemo(() => {
    if (hasControlledSessionOverride) {
      if (!controlledSessionTouched) return sessionConfig;
      return getSessionConfigBySlug(normalizeSessionSlug(sessionOverrideSlug || '')) || null;
    }
    if (!localSessionOverrideTouched) return sessionConfig;
    return getSessionConfigBySlug(normalizeSessionSlug(localSessionOverrideSlug || '')) || null;
  }, [
    controlledSessionTouched,
    hasControlledSessionOverride,
    localSessionOverrideSlug,
    localSessionOverrideTouched,
    sessionConfig,
    sessionOverrideSlug,
  ]);
  const { sessionConfig: contextSessionConfig, bootstrapProps: contextBootstrapProps } = useContextSessionConfig(
    normalizeSessionSlug(effectiveSessionSlugInput || ''),
    effectiveSessionConfigInput,
  );
  const resolvedSessionAliases = useMemo(
    () =>
      resolveSessionConfigAliases(
        {
          sessionSlug: effectiveSessionSlugInput,
          sessionConfig: contextSessionConfig,
        },
        {
          resolveBySlug: (slug: string) => getSessionConfigBySlug(slug),
        },
      ),
    [contextSessionConfig, effectiveSessionSlugInput],
  );
  const resolvedSessionSlug = resolvedSessionAliases.sessionSlug;
  const resolvedSessionConfig = useMemo<SurveyGeneratorSessionConfig>(() => {
    const cfg = asSurveyGeneratorPlainRecord(resolvedSessionAliases.sessionConfig) || {};
    const slug = normalizeSessionSlug(cfg.slug || resolvedSessionAliases.sessionSlug || '');
    return {
      ...cfg,
      slug,
      contracts: mergeSessionContractMaps(cfg.contracts, contracts),
    };
  }, [resolvedSessionAliases.sessionConfig, resolvedSessionAliases.sessionSlug, contracts]);
  const resolvedSessionIdHex = useMemo(
    () =>
      normalizeSessionIdHex(
        resolvedSessionConfig?.__registry?.sessionIdHex ||
          resolvedSessionConfig?.__registry?.sessionId ||
          resolvedSessionConfig?.sessionIdHex ||
          resolvedSessionConfig?.sessionId ||
          '',
      ),
    [resolvedSessionConfig],
  );
  const resolvedSessionIdToken = useMemo(
    () => toStr(resolvedSessionConfig?.__registry?.sessionId || resolvedSessionConfig?.sessionId || '').trim(),
    [resolvedSessionConfig],
  );
  const docSaveSessionToken = useMemo(
    () => resolvedSessionIdToken || resolvedSessionSlug || '',
    [resolvedSessionIdToken, resolvedSessionSlug],
  );
  const networkChainId = network?.id || null;
  const sessionKey = JSON.stringify([
    resolvedSessionSlug,
    resolvedSessionIdHex,
    docSaveSessionToken,
    resolvedSessionConfig.corsWorkerUrl,
    readCurrentWorkerHint(),
  ]);
  const destinationKey = JSON.stringify([sessionKey, account?.toLowerCase(), networkChainId]);
  // Changing away and back also invalidates work started under the previous selection.
  const generationVersion = useRef(0);
  React.useLayoutEffect(() => {
    generationVersion.current += 1;
  }, [destinationKey]);
  const docSaveGate = useMemo(() => resolveDocUploadsGate(resolvedSessionConfig), [resolvedSessionConfig]);
  const usesCloudflareDocStorage = useMemo(
    () => usesCloudflareSessionStorage(resolvedSessionConfig, { resource: 'docsContext' }),
    [resolvedSessionConfig],
  );
  const requiresLitDocStorage = useMemo(
    () => requiresLitForSessionStorage(resolvedSessionConfig, { resource: 'docsContext' }),
    [resolvedSessionConfig],
  );
  const usesWorkerNativeDocStorage = usesCloudflareDocStorage && !requiresLitDocStorage;
  const hasDocumentScope = hasSessionDocumentScope({
    usesCloudflare: usesCloudflareDocStorage,
    sessionSlug: resolvedSessionSlug,
    sessionIdHex: resolvedSessionIdHex,
  });
  const docSaveSessionLabel = useMemo(() => {
    const sessionName = toStr(resolvedSessionConfig?.sessionName).trim();
    if (sessionName) return sessionName;
    const slug = toStr(resolvedSessionSlug).trim();
    if (slug) return slug;
    return tr('Session');
  }, [resolvedSessionConfig, resolvedSessionSlug]);
  // The session's notes, links and the sources this person may read, for the questions to draw on.
  const sessionContextPrompt = useSessionContextPrompt({
    sessionSlug: resolvedSessionSlug || '',
    sessionConfig: resolvedSessionConfig,
    account,
    totalChars: GENERATOR_CONTEXT_CHARS,
  });
  const aiRequestOptions = useMemo(
    () => ({
      sessionSlug: resolvedSessionSlug || '',
      sessionConfig: resolvedSessionConfig,
      context: {
        account,
        providerLike: provider,
        chainId: networkChainId,
      },
    }),
    [resolvedSessionSlug, resolvedSessionConfig, account, provider, networkChainId],
  );

  const summaryGate = useMemo(() => {
    const cfg = resolvedSessionConfig || {};
    const preferredResources = ['docUploads', 'docUrls', 'arweave', 'default'];
    for (const resourceKey of preferredResources) {
      const gateState = resolveSponsoredGateStateForResource(cfg, resourceKey);
      if (gateState?.status === SPONSORED_GATE_STATES.OPEN) return null;
      if (gateState?.gate) return gateState.gate;
    }
    return resolveEncryptionGate(cfg);
  }, [resolvedSessionConfig]);
  const summaryGateAddresses = useMemo(() => getGateSbtAddresses(summaryGate), [summaryGate]);
  const summaryGateModeDefault = useMemo(() => normalizeGateMode(summaryGate), [summaryGate]);
  const summaryGateKey = summaryGateAddresses
    .map((addr) => addr.toLowerCase())
    .sort()
    .join('|');
  const docSaveSessionAudienceAvailable = usesWorkerNativeDocStorage || docSaveGate.hasRecipients;
  const activeSessionKey = useMemo(() => {
    const hasExplicit = typeof effectiveSessionSlugInput === 'string';
    if (!hasExplicit) return null;
    return normalizeSessionSlug(effectiveSessionSlugInput ?? '');
  }, [effectiveSessionSlugInput]);
  const sessionSelectorOptions: SurveyGeneratorSessionOption[] = useMemo(() => {
    const selectedSlug = normalizeSessionSlug(resolvedSessionSlug || activeSessionSlug || '');
    const options = new Map<string, SurveyGeneratorSessionOption>();
    const pushOption = (slugIn: unknown = '') => {
      const slug = normalizeSessionSlug(slugIn || '');
      const cfg = getSessionConfigBySlug(slug) || {};
      const sessionName = toStr(cfg?.sessionName || '').trim();
      const slugLabel = slug || 'General';
      const label =
        sessionName && sessionName.toLowerCase() !== slugLabel.toLowerCase()
          ? `${sessionName} (${slugLabel})`
          : sessionName || slugLabel;
      options.set(slug, {
        key: `database-session-${slug || 'general'}`,
        slug,
        label,
        selected: selectedSlug === slug,
        general: slug === '',
        primary: normalizeSessionSlug(activeSessionSlug || '') === slug,
        chipTestId: `ce-database-session-chip-${slug || 'general'}`,
      });
    };
    pushOption(selectedSlug);
    pushOption(activeSessionSlug);
    pushOption('');
    (getAllSessionSlugs({ includeEmpty: true }) || []).forEach(pushOption);
    return Array.from(options.values());
  }, [activeSessionSlug, resolvedSessionSlug]);
  const configSessionKey = useMemo(() => {
    if (typeof resolvedSessionConfig?.slug === 'string') return normalizeSessionSlug(resolvedSessionConfig.slug);
    return null;
  }, [resolvedSessionConfig?.slug]);
  const summaryGateSessionKey =
    activeSessionKey != null ? activeSessionKey : configSessionKey != null ? configSessionKey : '';
  const summaryGateMismatch =
    activeSessionKey != null && configSessionKey != null && activeSessionKey !== configSessionKey;
  const summaryGateSessionKeyRef = useRef(summaryGateSessionKey);
  const docSaveContextKeyRef = useRef('');
  const docSaveAutoAudienceRef = useRef(docSaveGate.hasRecipients ? 'session' : 'self');

  useEffect(() => {
    if (summaryGateSessionKeyRef.current === summaryGateSessionKey) return;
    summaryGateSessionKeyRef.current = summaryGateSessionKey;
    lastSummaryGateKeyRef.current = '';
    setSummaryGateSBTs([]);
    setSummaryGateMode('any');
  }, [summaryGateSessionKey]);

  useEffect(() => {
    if (summaryGateMismatch) return;
    if (!summaryGateAddresses.length) return;
    if (summaryGateSBTs.length > 0) return;
    if (lastSummaryGateKeyRef.current === summaryGateKey) return;
    lastSummaryGateKeyRef.current = summaryGateKey;
    setSummaryGateSBTs(summaryGateAddresses.map((addr) => ({ address: addr, name: addr })));
    if (summaryGateModeDefault) setSummaryGateMode(summaryGateModeDefault);
  }, [summaryGateAddresses, summaryGateKey, summaryGateModeDefault, summaryGateSBTs.length, summaryGateMismatch]);

  useEffect(() => {
    const nextContextKey = `${toStr(resolvedSessionSlug).trim().toLowerCase()}:${resolvedSessionIdHex}`;
    const nextDefaultAudience = docSaveSessionAudienceAvailable ? 'session' : 'self';
    if (docSaveContextKeyRef.current !== nextContextKey) {
      docSaveContextKeyRef.current = nextContextKey;
      docSaveAutoAudienceRef.current = nextDefaultAudience;
      setSaveDocAudience(nextDefaultAudience);
      setShowSaveDocAudienceMenu(false);
      return;
    }
    if (saveDocAudience !== docSaveAutoAudienceRef.current) return;
    if (docSaveAutoAudienceRef.current === nextDefaultAudience) return;
    docSaveAutoAudienceRef.current = nextDefaultAudience;
    setSaveDocAudience(nextDefaultAudience);
    setShowSaveDocAudienceMenu(false);
  }, [resolvedSessionSlug, resolvedSessionIdHex, docSaveSessionAudienceAvailable, saveDocAudience]);

  useEffect(() => {
    if (additionalSources.length > 0) return;
    setSaveExtraSourcesToDocLibrary(false);
    setShowSaveDocAudienceMenu(false);
  }, [additionalSources.length]);

  const abortedRef = React.useRef(false);
  useEffect(() => {
    abortedRef.current = false;
    return () => {
      abortedRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (loading && !waitTimerRef.current) {
      setWaitingSeconds(0);
      waitTimerRef.current = setInterval(() => setWaitingSeconds((s: number) => s + 1), 1000);
    } else if (!loading && waitTimerRef.current) {
      clearInterval(waitTimerRef.current);
      waitTimerRef.current = null;
    }
    return () => {
      if (waitTimerRef.current) {
        clearInterval(waitTimerRef.current);
        waitTimerRef.current = null;
      }
    };
  }, [loading]);

  // Handle Transcript Mode Toggle
  const handleTranscriptModeToggle = () => {
    setTranscriptMode((prev: boolean) => {
      const newVal = !prev;
      if (!newVal) {
        setAudioFile(null);
      }
      return newVal;
    });
  };

  function buildSinglePrompt(sourceDocContent: unknown, overrides: GenerationPromptOverrides = {}) {
    return buildSingleGenerationPrompt({
      promptTemplate: seedGenPrompt,
      sourceDocContent,
      count,
      selectedTypes: selectedQuestionTypes,
      defaultTags,
      transcriptMode,
      overrides,
      sessionInstructions: resolvedSessionConfig?.questionsGenPrompt || '',
    });
  }

  async function makeSingleAiCall(
    sourceDocContent: unknown,
    overrides: GenerationPromptOverrides = {},
    requestedCount: number = count,
  ) {
    const prompt = buildSinglePrompt(sourceDocContent, overrides);
    const raw = await callAI(prompt, {
      ...aiRequestOptions,
      taskType: 'generate',
      response_format: GENERATED_QUESTIONS_RESPONSE_FORMAT,
    });
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error(tr('No JSON object found in AI response'));
    const parsed = JSON.parse(match[0]) as GeneratedAiQuestionPayload;
    if (!Array.isArray(parsed.questions)) throw new Error(tr('AI response missing "questions" array'));
    const expectedCount = Number(requestedCount);
    if (Number.isInteger(expectedCount) && expectedCount > 0 && parsed.questions.length !== expectedCount) {
      cacheLog.warn('[AudioSurveyGenerator] AI returned question count mismatch', {
        requestedCount: expectedCount,
        returnedCount: parsed.questions.length,
      });
    }
    return parsed;
  }

  function processAndSetQuestions(
    aiData: GeneratedAiQuestionPayload,
    docs: string[],
    fallbackTitle: string = effectiveSurveyTitle,
  ) {
    const { statements, surveyTitle } = buildGeneratedSurveyStatements({
      aiData,
      selectedTypes: selectedQuestionTypes,
      count,
      fallbackTitle,
      generateQuestionId: generateSurveyGeneratorQuestionId,
      sessionConfig: resolvedSessionConfig,
    });
    if (!statements.length && !aiData.questions?.length) {
      setNoneFound(true);
      return false;
    }
    if (!statements.length) {
      throw new Error(
        tr('Generation returned no usable questions. Try a different source or enable another question type.'),
      );
    }
    if (
      draftEditedRef.current &&
      !window.confirm(tr('Replace your edited questions with the newly generated questions?'))
    ) {
      return false;
    }
    draftEditedRef.current = false;
    setAuthoringGeneration((generation) => generation + 1);
    setStatementsToUpload(statements);
    setAuthoringSession({ key: sessionKey, slug: resolvedSessionSlug, config: resolvedSessionConfig });
    setSurveyTitle(surveyTitle);
    setDocumentURLs(docs);

    if (typeof onQuestionsGenerated === 'function') {
      onQuestionsGenerated(statements, docs, surveyTitle);
    }
    return true;
  }

  const changeAdditionalSources: typeof setAdditionalSources = (update) => {
    selectionWarningsRef.current = [];
    setAdditionalSources(update);
  };

  const clearSubmittedUrl = () => setAdditionalUrlInput((current) => (current === additionalUrlInput ? '' : current));

  const queueAdditionalUrlSource = (rawUrl: string) => {
    changeAdditionalSources((prev) => [
      ...prev,
      {
        id: buildAdditionalSourceId(additionalSourceIdRef),
        type: 'url',
        value: rawUrl,
        name: rawUrl,
      },
    ]);
    setError('');
    clearSubmittedUrl();
    setImagePickerStatusText('');
    setImagePickerStatusTone('default');
  };

  const addAdditionalUrl = async () => {
    const rawUrl = toStr(additionalUrlInput).trim();
    if (!rawUrl) return;

    if (isLikelyImageUrl(rawUrl)) {
      try {
        const file = await fetchImageFromURL(rawUrl);
        if (abortedRef.current) return;
        const { validFiles } = queueAdditionalPhotoFiles([file]);
        if (validFiles.length === 0) {
          queueAdditionalUrlSource(rawUrl);
          return;
        }
        clearSubmittedUrl();
        setImagePickerStatusText('');
        setImagePickerStatusTone('default');
        return;
      } catch (err: unknown) {
        setError(getSurveyGeneratorErrorMessage(err, tr('Image URL could not be loaded.')));
        return;
      }
    }

    queueAdditionalUrlSource(rawUrl);
  };

  const handleUrlKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addAdditionalUrl();
    }
  };

  const adjustQuestionCount = (delta: number) => {
    setCount((previousCount: number) => clampQuestionCount(previousCount + delta));
  };

  const queueAdditionalPhotoFiles = (files: SourceFileLike | SourceFileLike[] = []) => {
    const { invalidCount, nextSources, validFiles } = buildQueuedPhotoSourceBatch(files, additionalSourceIdRef);

    if (validFiles.length > 0) {
      changeAdditionalSources((prev) => [...prev, ...nextSources]);
    }

    if (invalidCount > 0) {
      setError(buildUnsupportedPhotoMessage(invalidCount));
    } else if (validFiles.length > 0) {
      setError('');
    }
    return { validFiles, invalidCount };
  };

  const queueAdditionalUploadedFiles = (files: SourceFileLike | SourceFileLike[] = []) => {
    const { nextSources, invalidCount } = buildQueuedUploadedSourceBatch(files, additionalSourceIdRef);

    if (nextSources.length > 0) {
      changeAdditionalSources((prev) => [...prev, ...nextSources]);
    }

    if (invalidCount > 0) {
      const selected = Array.isArray(files) ? files : [files];
      const skippedNames = selected
        .filter((file) => !nextSources.some((source) => source.value === file))
        .map((file) => file.name || tr('Unnamed file'));
      const skipped = tr('Skipped: {names}.', { names: skippedNames.join(', ') });
      const warning = `${buildUnsupportedSourceMessage(invalidCount)} ${skipped}`;
      selectionWarningsRef.current = [...new Set([...selectionWarningsRef.current, warning])];
      setSourceWarnings((previous) => [...new Set([...previous, warning])]);
    } else if (nextSources.length > 0) {
      setError('');
    }

    return { nextSources, invalidCount };
  };

  const handleAdditionalSourceUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    queueAdditionalUploadedFiles(Array.from(files));
    e.target.value = '';
  };

  const handleImagePickerUploadClick = () => {
    setImagePickerStatusText('');
    setImagePickerStatusTone('default');
    if (imagePickerInputRef.current) imagePickerInputRef.current.click();
  };

  const handleImagePickerPaste = async () => {
    const clipboardResult = await readCompactImageClipboard({
      fileNamePrefix: 'clipboard-context-image',
    });

    if (clipboardResult?.kind === 'file' && clipboardResult.file) {
      queueAdditionalPhotoFiles([clipboardResult.file]);
      setImagePickerStatusText('');
      setImagePickerStatusTone('default');
      return;
    }

    if (clipboardResult?.kind === 'text') {
      setAdditionalUrlInput(toStr(clipboardResult.text).trim());
      setImagePickerStatusText(tr('Pasted URL into Add URL.'));
      setImagePickerStatusTone('default');
      return;
    }

    setImagePickerStatusText(clipboardResult?.error || tr('Clipboard does not contain a supported image or URL.'));
    setImagePickerStatusTone('error');
  };

  const removeAdditionalSource = (sourceId: string) => {
    changeAdditionalSources((prev) => prev.filter((source) => source?.id !== sourceId));
  };

  const updateAdditionalSourceById = (sourceId: string, patch: SurveyGeneratorAdditionalSourcePatch) => {
    setAdditionalSources((prev) =>
      prev.map((source) =>
        source?.id === sourceId
          ? ({
              ...source,
              ...(typeof patch === 'function' ? patch(source) : patch),
            } as SurveyGeneratorAdditionalSource)
          : source,
      ),
    );
  };

  const analyzeQueuedPhotoSources = async (sources: SurveyGeneratorAdditionalSource[] = []) => {
    const queuedSources = Array.isArray(sources) ? sources : [];
    const analysisBySourceId: PhotoAnalysisBySourceId = new Map();
    for (const source of queuedSources) {
      if (source?.type !== 'photo') continue;
      const cachedAnalysis = toStr(source?.analysisText).trim();
      if (cachedAnalysis) {
        analysisBySourceId.set(source.id, cachedAnalysis);
        updateAdditionalSourceById(source.id, {
          analysisStatus: 'ready',
          analysisError: '',
          analysisText: cachedAnalysis,
        });
        continue;
      }

      updateAdditionalSourceById(source.id, {
        analysisStatus: 'loading',
        analysisError: '',
        analysisExpanded: false,
      });
      try {
        const result = await analyzePhotoForQuestionGeneration(source.value, aiRequestOptions);
        if (abortedRef.current) return analysisBySourceId;
        const analysisText = toStr(result?.text || result).trim();
        if (!analysisText) {
          throw new Error(tr('Photo analysis returned no usable text.'));
        }
        analysisBySourceId.set(source.id, analysisText);
        updateAdditionalSourceById(source.id, {
          analysisStatus: 'ready',
          analysisError: '',
          analysisText,
        });
      } catch (err: unknown) {
        const message = getSurveyGeneratorErrorMessage(err, tr('Photo analysis failed.'));
        updateAdditionalSourceById(source.id, {
          analysisStatus: 'error',
          analysisError: message,
          analysisExpanded: false,
        });
        throw new Error(
          tr('Photo analysis failed for {name}: {message}', { name: source?.name || tr('photo'), message }),
        );
      }
    }
    return analysisBySourceId;
  };

  const togglePhotoAnalysisExpanded = (sourceId: string) => {
    updateAdditionalSourceById(sourceId, (source) => ({
      analysisExpanded: source.type === 'photo' ? !source.analysisExpanded : true,
    }));
  };

  const resolveDocSaveEncryption = (): SurveyGeneratorDocSaveEncryption | null => {
    if (usesWorkerNativeDocStorage) return null;
    if (usesCloudflareDocStorage && requiresLitDocStorage) {
      throw new Error(tr('Lit-encrypted Cloudflare session documents are not supported yet.'));
    }
    const fallbackChainId = Number(network?.id || 0) || null;
    if (saveDocAudience === 'session') {
      const litHooks = getActiveLitHooks();
      if (!litHooks || typeof litHooks.saveKey !== 'function') {
        throw new Error(tr('Connect a wallet to add sources to session context.'));
      }
      if (!docSaveSessionAudienceAvailable) {
        throw new Error(tr('Session docUploads gate is unavailable or empty.'));
      }
      const chainId = Number(docSaveGate.chainId || fallbackChainId || 0) || null;
      const litChain = resolveLitChain({ chainId });
      const accessControlConditions = buildSbtAccessControlConditions({
        sbtAddresses: docSaveGate.sbtAddresses,
        chainId,
        litChain,
        mode: docSaveGate.mode || 'any',
      });
      if (!accessControlConditions) {
        throw new Error(tr('Session docUploads gate has no valid SBT addresses.'));
      }
      return {
        enabled: true,
        saveKey: litHooks.saveKey,
        accessControlConditions,
        litChain,
        chainId,
        ...(litHooks.litNetwork ? { litNetwork: litHooks.litNetwork } : {}),
        ...(litHooks.connectTimeout ? { connectTimeout: litHooks.connectTimeout } : {}),
        ...(litHooks.providerLike ? { providerLike: litHooks.providerLike } : {}),
        ...(litHooks.resourceAbilityRequests ? { resourceAbilityRequests: litHooks.resourceAbilityRequests } : {}),
        contextLabel: `doc:${resolvedSessionSlug || ''}`,
      };
    }

    if (!toStr(account).trim()) {
      throw new Error(tr('Connect a wallet to save private doc sources.'));
    }
    if (!fallbackChainId) {
      throw new Error(tr('Connected wallet chain is unavailable for private doc save.'));
    }

    return {
      enabled: true,
      recipientType: 'self-eip712-v1',
      mode: 'self',
      selfRecipient: true,
      chainId: fallbackChainId,
      contextLabel: `doc-self:${resolvedSessionSlug || ''}`,
    };
  };

  const uploadSourcesToDocLibrary = async ({
    sources = [],
    photoAnalysisBySourceId = new Map(),
    includePhotoAnalysis = true,
    titleOverride = '',
  }: UploadSourcesToDocLibraryArgs = {}) => {
    const queuedSources = Array.isArray(sources) ? sources : [];
    const encryption = resolveDocSaveEncryption();
    const docStorageBackend = usesWorkerNativeDocStorage ? STORAGE_BACKENDS.CLOUDFLARE : STORAGE_BACKENDS.LIT_ARWEAVE;
    const savedViewerUrls: UploadedSourceDocRef[] = [];
    const singleSourceTitle = queuedSources.length === 1 ? toStr(titleOverride).trim() : '';

    const workerOrigin = readCurrentWorkerHint();
    const destination = JSON.stringify([
      account?.toLowerCase(),
      resolvedSessionSlug,
      resolvedSessionIdHex,
      docSaveSessionToken,
      docStorageBackend,
      resolvedSessionConfig.corsWorkerUrl,
      workerOrigin,
      networkChainId,
      encryption?.mode,
      encryption?.chainId,
      encryption?.litNetwork,
      encryption?.accessControlConditions,
    ]);
    const uploadArgs = {
      sessionSlug: resolvedSessionSlug || '',
      sessionConfig: resolvedSessionConfig,
      account,
      providerLike: provider,
      chainId: usesWorkerNativeDocStorage ? null : networkChainId,
      ...(encryption ? { encryption } : {}),
    };
    // A typed URL gets a new temporary ID on each attempt. Files are immutable and have stable queue IDs.
    const pending = queuedSources.map((source) => {
      const name = singleSourceTitle || source.name || '';
      const key = JSON.stringify([destination, source.type, source.type === 'url' ? source.value : source.id, name]);
      const analysis =
        includePhotoAnalysis && source.type === 'photo'
          ? toStr(photoAnalysisBySourceId.get(source.id) || source.analysisText).trim()
          : '';
      return { source, name, key, analysis, analysisKey: analysis ? JSON.stringify([key, analysis]) : '' };
    });
    const uploads = sourceUploads.current;
    const activeKeys = new Set(pending.flatMap(({ key, analysisKey }) => [key, analysisKey]));
    for (const key of uploads.keys()) if (!activeKeys.has(key)) uploads.delete(key);

    const viewerUrl = (result: DocLibraryUploadResult, kind: string, name: string) =>
      buildSessionDocLibraryViewerUrlForGenerator({
        sessionToken: docSaveSessionToken,
        txId: result.txId,
        storage: result.storage || docStorageBackend,
        kind: result.kind || kind,
        workerOrigin,
        name,
      }) ||
      result.url ||
      '';

    for (const { source, name, key, analysis, analysisKey } of pending) {
      if (abortedRef.current) break;
      const kind = source.type === 'url' ? 'link' : 'file';
      const tags = mergeTags(
        buildDocLibraryCommonTags({ kind, storage: docStorageBackend }),
        buildDocLibrarySessionTags({ sessionIdHex: resolvedSessionIdHex }),
        source.type === 'photo' ? buildDocLibraryRoleTags({ role: DOC_LIBRARY_DOC_ROLES.PHOTO }) : [],
      );
      const result = await saveOnce(uploads, key, () =>
        source.type === 'url'
          ? uploadDocLibraryUrlRecordForGenerator({
              ...uploadArgs,
              tags,
              url: source.value,
              title: name,
              ...(encryption
                ? { encryption: { ...encryption, contextLabel: `doc-link:${resolvedSessionSlug || ''}` } }
                : {}),
            })
          : uploadDocLibraryFileForGenerator({
              ...uploadArgs,
              tags,
              file: singleSourceTitle ? renameFileForLibraryUpload(source.value, singleSourceTitle) : source.value,
            }),
      );
      if (abortedRef.current) break;
      const viewerUrls = [viewerUrl(result, kind, name)];
      if (analysis) {
        const filename = buildPhotoAnalysisFilename(source.name);
        const attachment = await saveOnce(uploads, analysisKey, () =>
          uploadDocLibraryFileForGenerator({
            ...uploadArgs,
            file: new File([buildPhotoAnalysisMarkdown({ photoName: source.name, analysisText: analysis })], filename, {
              type: 'text/markdown',
            }),
            tags: mergeTags(
              buildDocLibraryCommonTags({ kind: 'file', storage: docStorageBackend }),
              buildDocLibrarySessionTags({ sessionIdHex: resolvedSessionIdHex }),
              buildDocLibraryRoleTags({ role: DOC_LIBRARY_DOC_ROLES.PHOTO_ANALYSIS, derivedFromTxId: result.txId }),
            ),
          }),
        );
        if (abortedRef.current) break;
        viewerUrls.push(viewerUrl(attachment, 'file', filename));
      }
      savedViewerUrls.push({ sourceId: source.id, viewerUrls });
    }

    return savedViewerUrls;
  };

  const saveQueuedSourcesToDocLibrary = async (
    sources: SurveyGeneratorAdditionalSource[] = [],
    photoAnalysisBySourceId: PhotoAnalysisBySourceId = new Map(),
    { force = false }: { force?: boolean } = {},
  ) => {
    const queuedSources = Array.isArray(sources) ? sources : [];
    if ((!force && !saveExtraSourcesToDocLibrary) || queuedSources.length === 0) return [];
    if (abortedRef.current) return [];
    if (!loginComplete) {
      if (typeof toggleLoginModal === 'function') {
        toggleLoginModal(true);
        const loginRequiredError = new Error(tr('Log in to add sources to session context.')) as Error & {
          code?: string;
        };
        loginRequiredError.code = CONTEXT_SAVE_LOGIN_REQUIRED_CODE;
        throw loginRequiredError;
      }
      throw new Error(tr('Log in to add sources to session context.'));
    }
    if (!hasDocumentScope) {
      throw new Error(tr('Session ID is unavailable; cannot save session docs.'));
    }

    return uploadSourcesToDocLibrary({
      sources: queuedSources,
      photoAnalysisBySourceId,
      includePhotoAnalysis: analyzeBeforeLibraryUpload,
      titleOverride: effectiveSurveyTitle,
    });
  };

  const handleAddSourcesToSession = async () => {
    const { effectiveSources } = buildEffectiveAdditionalSources();
    if (effectiveSources.length === 0) return;

    setError('');
    setActiveAction('library');
    setLoading(true);
    setWaitingSeconds(0);

    try {
      const photoAnalysisBySourceId = analyzeBeforeLibraryUpload
        ? await analyzeQueuedPhotoSources(effectiveSources)
        : new Map<string, string>();
      if (abortedRef.current) return;

      const savedDocRefs = await saveQueuedSourcesToDocLibrary(effectiveSources, photoAnalysisBySourceId, {
        force: true,
      });
      if (abortedRef.current) return;

      sourceUploads.current.clear();
      const savedSourceIds = new Set(savedDocRefs.map((entry) => entry.sourceId).filter(Boolean));
      changeAdditionalSources((current) => current.filter((source) => !savedSourceIds.has(source.id)));
      clearSubmittedUrl();
      setSaveExtraSourcesToDocLibrary(false);
      setDocumentURLs(savedDocRefs.flatMap((entry) => entry.viewerUrls).filter(Boolean));
      notify.success(
        trPlural(savedDocRefs.length, 'Source added to {session}.', '{count} sources added to {session}.', {
          count: savedDocRefs.length,
          session: docSaveSessionLabel,
        }),
      );
    } catch (err: unknown) {
      if (!abortedRef.current) {
        if ((err as { code?: unknown } | null | undefined)?.code === CONTEXT_SAVE_LOGIN_REQUIRED_CODE) return;
        setError(getSurveyGeneratorErrorMessage(err, tr('Could not add sources to the session.')));
      }
    } finally {
      if (!abortedRef.current) {
        setLoading(false);
        setActiveAction('');
        setWaitingSeconds(0);
      }
    }
  };

  const buildEffectiveAdditionalSources = (): SurveyGeneratorAdditionalSourcesResult => {
    return buildEffectiveAdditionalSourceList({
      additionalSources,
      additionalUrlInput,
      ref: additionalSourceIdRef,
    }) as SurveyGeneratorAdditionalSourcesResult;
  };

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading || !selectedQuestionTypes.length) return;
    const version = generationVersion.current;
    const stopped = () => abortedRef.current || version !== generationVersion.current;
    setError('');
    setNoneFound(false);
    setActiveAction('generate');
    setSourceWarnings([...selectionWarningsRef.current]);
    selectionWarningsRef.current = [];

    let currentDocumentURLs: string[] = [];
    let content = '';
    let extractedCharacters = 0;
    const { effectiveSources } = buildEffectiveAdditionalSources();
    const shouldClearAdditionalUrlInput = Boolean(additionalUrlInput && additionalUrlInput.trim());
    let sourceTypeOverride = '';

    try {
      setLoading(true);
      setWaitingSeconds(0);

      // 1. Extract content (Text or Audio Transcript)
      if (transcriptMode && audioFile) {
        const name = (audioFile.name || '').toLowerCase();
        const okExt = /\.(m4a|mp3|aac|wav|webm|mp4|3gp|ogg|opus)$/i.test(name) || /^audio\//.test(audioFile.type);
        if (!okExt) throw new Error(tr('Unsupported audio type.'));

        setIsTranscribing(true);
        const transcript = await transcribeAudio(audioFile, aiRequestOptions);
        if (stopped()) return;
        setIsTranscribing(false);

        content = (transcript || '').trim();
        if (content.length < 50) throw new Error(tr('Transcription too short.'));
      } else if (pastedText && pastedText.trim().length > 0) {
        content = pastedText.trim();
        if (isSingleHttpUrlInput(content)) {
          currentDocumentURLs.push(content);
          sourceTypeOverride = 'webpage';
          const fetched = await fetchContentFromURL(content, aiRequestOptions);
          if (stopped()) return;
          const fetchedText = (fetched || '').trim();
          if (fetchedText.length < 50) {
            throw new Error(tr('Could not extract content from URL. Try pasting the article text directly.'));
          }
          content = fetchedText;
        }
      }

      extractedCharacters = content.length;
      const photoAnalysisBySourceId = await analyzeQueuedPhotoSources(effectiveSources);
      if (stopped()) return;
      const savedDocRefs = await saveQueuedSourcesToDocLibrary(effectiveSources, photoAnalysisBySourceId);
      if (stopped()) return;
      const savedDocRefsBySourceId = new Map(
        savedDocRefs
          .filter((entry: UploadedSourceDocRef) => entry?.sourceId)
          .map((entry: UploadedSourceDocRef) => [entry.sourceId, entry]),
      );

      // 2. Process Additional Sources
      if (effectiveSources.length > 0) {
        const photoSources = effectiveSources.filter((src): src is SurveyGeneratorPhotoSource => src?.type === 'photo');
        const nonPhotoSources = effectiveSources.filter(
          (src): src is SurveyGeneratorNonPhotoSource => src?.type !== 'photo',
        );
        const additionalContentSections: string[] = [];

        if (photoSources.length > 0) {
          photoSources.forEach((src) => {
            const analysisText = toStr(photoAnalysisBySourceId.get(src?.id)).trim();
            if (!analysisText) return;
            extractedCharacters += analysisText.length;
            additionalContentSections.push(`--- Photo Source: ${src.name} ---\n\n${analysisText}`);
          });
        }

        if (nonPhotoSources.length > 0) {
          const additionalContent = await processAdditionalSources(
            nonPhotoSources as Array<{ type: 'url' | 'file'; value: string | File; name: string }>,
            aiRequestOptions,
          );
          if (stopped()) return;
          if (additionalContent.text) additionalContentSections.push(additionalContent.text.trim());
          extractedCharacters += additionalContent.extractedCharacters;
          if (additionalContent.skipped.length) {
            setSourceWarnings((previous) => [
              ...new Set([
                ...previous,
                ...additionalContent.skipped.map(({ name, reason }) =>
                  tr('Skipped {name}: {reason}', { name, reason }),
                ),
              ]),
            ]);
          }
        }

        const mergedAdditionalContent = additionalContentSections.filter(Boolean).join('\n\n');
        if (mergedAdditionalContent) {
          if (content) {
            content = `${content}\n\n--- Additional Context ---\n\n${mergedAdditionalContent}`;
          } else {
            content = mergedAdditionalContent;
          }
        }
        effectiveSources.forEach((src) => {
          const savedRef = savedDocRefsBySourceId.get(src?.id || '');
          if (savedRef?.viewerUrls?.length) {
            currentDocumentURLs.push(...savedRef.viewerUrls.filter(Boolean));
            return;
          }
          if (src.type === 'url') currentDocumentURLs.push(src.value);
        });
        const hasPrimaryTextInput = Boolean(pastedText && pastedText.trim().length > 0);
        const additionalSourcesAreAllUrls = effectiveSources.every((src) => src.type === 'url');
        if (!transcriptMode && !hasPrimaryTextInput && additionalSourcesAreAllUrls) {
          sourceTypeOverride = 'webpage';
        }
        if (!transcriptMode && !hasPrimaryTextInput && photoSources.length > 0 && nonPhotoSources.length === 0) {
          sourceTypeOverride = 'document';
        }
      }

      if (!content || extractedCharacters < 50) {
        throw new Error(
          tr(
            'Total extracted content is too short (min 50 chars). Paste the source text, record audio, or add a readable TXT, Markdown, CSV, JSON, or URL source.',
          ),
        );
      }

      let sourceForQuestions = content;
      // We'll build the final doc list starting with user-provided URLs
      let finalDocUrls = [...currentDocumentURLs];

      // 3. Transcript Mode: Generate Summary -> Optional Upload -> Prepare for Questions
      if (transcriptMode) {
        // A. Generate Summary
        const md = await generateAudioDiscussionSummary(content, {
          style: 'reading-group',
          ...aiRequestOptions,
        });
        if (stopped()) return;

        sourceForQuestions = md;

        // B. Upload to Arweave (if toggled). The upload can't encrypt yet, so a
        // summary marked for encryption stays off Arweave rather than going up as plain text.
        if (uploadSummaryToArweave && !encryptSummary) {
          try {
            // Keep just the latest receipt. The uploader resolves the Arweave key for this destination.
            const uploads = summaryUploads.current;
            const key = JSON.stringify([destinationKey, md]);
            if (!uploads.has(key)) uploads.clear();
            const { url } = await saveOnce(uploads, key, () =>
              uploadMarkdownSummaryToArweave(md, {
                sessionSlug: resolvedSessionSlug || '',
                sessionConfig: resolvedSessionConfig,
                context: { account, providerLike: provider, chainId: network?.id },
              }),
            );
            if (stopped()) return;

            if (url) {
              finalDocUrls.unshift(url);
            }
          } catch (uploadErr) {
            if (stopped()) return;
            cacheLog.error('Summary upload failed:', uploadErr);
            // We don't abort the whole process; just warn and proceed with questions
            setError(tr('Warning: Summary upload failed, but generating questions...'));
          }
        }
      }

      // 4. Generate Questions, with the session's context as untrusted background.
      if (sessionContextPrompt.text) sourceForQuestions = `${sourceForQuestions}\n\n${sessionContextPrompt.text}`;
      const aiData = await makeSingleAiCall(
        sourceForQuestions,
        {
          sourceTypeOverride: transcriptMode ? 'document' : sourceTypeOverride || undefined,
          multiSpeakerHintOverride: transcriptMode ? 'likely_multiple_speakers' : undefined,
        },
        count,
      );
      if (stopped()) return;

      // 5. Spawn Survey Tool
      // This updates state.documentURLs, which CreateQuestionsAndSurveys picks up
      if (processAndSetQuestions(aiData, finalDocUrls)) {
        if (shouldClearAdditionalUrlInput) clearSubmittedUrl();
      }
    } catch (err: unknown) {
      if (!stopped()) {
        if ((err as { code?: unknown } | null | undefined)?.code === CONTEXT_SAVE_LOGIN_REQUIRED_CODE) return;
        setError(getSurveyGeneratorErrorMessage(err, tr('Generation failed.')));
      }
    } finally {
      if (!abortedRef.current) {
        if (version !== generationVersion.current) setError(tr('The signed-in account or session changed.'));
        setLoading(false);
        setActiveAction('');
        setIsTranscribing(false);
        setWaitingSeconds(0);
      }
    }
  }

  function renderCreateSurveyComponent() {
    if (!authoringSession || statementsToUpload.length === 0) return null;
    const sameSession = authoringSession.key === sessionKey;
    const config = sameSession ? resolvedSessionConfig : authoringSession.config;
    const preformedSurvey = effectiveSurveyTitle ? { title: effectiveSurveyTitle } : null;
    const resolvedContracts = (config.contracts || {}) as UnknownRecord;

    return (
      <div className={styles.createSurveyContainer} hidden={isExplorerViewMode || !sameSession}>
        <Suspense fallback={<div className={styles.viewModeEmptyState}>{tr('Loading question authoring...')}</div>}>
          <LazyCreateQuestionsAndSurveys
            key={authoringGeneration}
            onDraftEditedChange={(edited: boolean) => {
              draftEditedRef.current = edited;
            }}
            miniaturized={minified}
            preformedQuestions={statementsToUpload}
            preformedSurvey={preformedSurvey}
            account={account}
            loginComplete={loginComplete}
            sessionConfig={config}
            contracts={resolvedContracts}
            activeSessionSlug={authoringSession.slug}
            provider={provider}
            network={network}
            toggleLoginModal={toggleLoginModal}
            defaultTags={defaultTags as string[] | string | undefined}
            documentURLs={documentURLs}
            litHooks={scopedLitHooks}
            onUploadComplete={(surveyHash: unknown) => {
              draftEditedRef.current = false;
              setAuthoringSession(null);
              setStatementsToUpload([]);
              setSurveyTitle('');
              setDocumentURLs([]);
              setPastedText('');
              setAudioFile(null);
              if (surveyHash) {
                alert(tr('Upload complete! Survey ID: {surveyId}', { surveyId: String(surveyHash) }));
              } else {
                alert(tr('Upload complete! Questions added.'));
              }
            }}
          />
        </Suspense>
      </div>
    );
  }

  const toggleQuestionType = (type: SurveyGeneratorQuestionTypeKey) => {
    setQuestionTypes((prev: QuestionTypeSelection) => ({ ...prev, [type]: !prev[type] }));
  };

  const refreshAIPromptModelLabel = React.useCallback(async () => {
    try {
      const aiCfg = await getEffectiveAiConfigForGenerator({
        ...aiRequestOptions,
        resolveSecrets: false,
      });
      if (abortedRef.current) return;
      setAiPromptModelLabel(formatAiPromptModelLabel(aiCfg));
    } catch {
      if (abortedRef.current) return;
      setAiPromptModelLabel(tr('Configured model'));
    }
  }, [aiRequestOptions]);

  useEffect(() => {
    if (!showAIPrompt) return;
    refreshAIPromptModelLabel();
  }, [showAIPrompt, refreshAIPromptModelLabel]);

  const toggleAIPrompt = () => {
    setShowAIPrompt((prev: boolean) => {
      const nextOpen = !prev;
      if (nextOpen && !aiPromptLoaded) {
        setAiPromptText(seedGenPrompt);
        setAiPromptLoaded(true);
      }
      return nextOpen;
    });
  };

  const copyAIPromptToClipboard = (event: React.MouseEvent<HTMLButtonElement>) => {
    const text = aiPromptText || '';
    if (!text) return;
    // The prompt shown beside the button, selected to copy by hand where copying is refused.
    const shown = event.currentTarget.parentElement?.querySelector('pre') ?? null;
    void copyText(text).then((copied) => {
      if (!copied) {
        selectText(shown);
        notify.error(tr("Copying isn't allowed here, so the prompt is selected. Copy it yourself."));
        return;
      }
      notify.success(tr('Copied to clipboard'));
      setAiPromptCopySuccess(true);
      setTimeout(() => setAiPromptCopySuccess(false), 1500);
    });
  };

  const handleDatabaseSessionSelect = (slugIn: unknown) => {
    setLocalSessionOverrideTouched(true);
    setLocalSessionOverrideSlug(normalizeSessionSlug(slugIn || ''));
  };

  const resetDatabaseSessionSelection = () => {
    setLocalSessionOverrideTouched(false);
    setLocalSessionOverrideSlug(null);
  };

  const hasGenerateInputContent = hasDatabaseToolInputContent({
    pastedText,
    additionalUrlInput,
    additionalSources,
    audioFile,
  });
  const shouldShowGenerateButton = hasGenerateInputContent || (loading && activeAction === 'generate');
  const shouldShowQuestionConfiguration = toStr(pastedText).trim().length > 0;
  const queuedPhotoSources = useMemo(
    () => additionalSources.filter((source): source is SurveyGeneratorPhotoSource => source?.type === 'photo'),
    [additionalSources],
  );
  const queuedNonPhotoSources = useMemo(
    () => additionalSources.filter((source): source is SurveyGeneratorNonPhotoSource => source?.type !== 'photo'),
    [additionalSources],
  );
  const hasUploadedFileSources = useMemo(
    () => Boolean(audioFile) || additionalSources.some((source) => source?.type === 'file' || source?.type === 'photo'),
    [additionalSources, audioFile],
  );
  const effectiveSurveyTitle = hasUploadedFileSources ? toStr(surveyTitle).trim() : '';
  const hasTypedUrlSource = toStr(additionalUrlInput).trim().length > 0;
  const hasTranscriptModeInput = toStr(pastedText).trim().length > 0 || hasTypedUrlSource;
  const shouldShowSaveExtraSourcesControl = additionalSources.length > 0 || hasTypedUrlSource;
  const shouldShowAddToSessionButton = shouldShowSaveExtraSourcesControl || (loading && activeAction === 'library');
  const saveDocAudienceLabel =
    saveDocAudience === 'session' && docSaveSessionAudienceAvailable ? docSaveSessionLabel : tr('only me');
  const isExplorerViewMode = !minified && explorerMode === 'view';
  const showInternalSessionSelector = !minified && !hideInternalSessionSelector && !hasControlledSessionOverride;

  useEffect(() => {
    if (!hasTranscriptModeInput && transcriptMode) {
      setTranscriptMode(false);
      setAudioFile(null);
    }
  }, [hasTranscriptModeInput, transcriptMode]);

  const renderExplorerViewMode = () => (
    <div className={styles.viewModeShell} data-testid={E2E_TESTIDS.DATABASE_VIEW_PANEL}>
      <div className={styles.viewModeContent}>
        {hasDocumentScope ? (
          <DocumentLibraryPanel
            provider={provider}
            network={network}
            account={account}
            loginComplete={loginComplete}
            toggleLoginModal={toggleLoginModal}
            sessionSlug={resolvedSessionSlug}
            sessionConfig={resolvedSessionConfig}
            mode="session"
            sessionIdHex={resolvedSessionIdHex}
            compact={false}
            pageSize={10}
            showUploadControls={false}
            litHooks={scopedLitHooks as SurveyGeneratorLitHooks | null | undefined}
          />
        ) : (
          <div className={styles.viewModeEmptyState}>
            {tr('Select a session with docs to view the session library here.')}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className={minified ? `${styles.databaseTool} ${styles.minified}` : styles.databaseTool}>
      {showInternalSessionSelector && (
        <div className={styles.sessionSelectorTriggerRow} data-testid="ce-database-session-selector">
          <button
            type="button"
            className={styles.sessionSelectorToggle}
            data-ce-control-appearance="frameless"
            aria-label={tr('AudioSurveyGenerator session selector')}
            data-testid="ce-database-session-selector-toggle"
            onClick={() => setShowSessionSelector((value: boolean) => !value)}
          >
            <FontAwesomeIcon icon={faCog} />
          </button>
          {showSessionSelector && (
            <div className={styles.sessionSelectorPopover} data-testid="ce-database-session-selector-panel">
              <div className={styles.sessionSelectorPopoverHeader}>
                <div className={styles.sessionSelectorHint}>
                  {localSessionOverrideTouched
                    ? tr('Using a local AudioSurveyGenerator override.')
                    : tr('Using the global primary session by default.')}
                </div>
                {localSessionOverrideTouched ? (
                  <Button size="sm" color="secondary" outline onClick={resetDatabaseSessionSelection}>
                    {tr('Use global default')}
                  </Button>
                ) : null}
              </div>
              <SessionChipSelector options={sessionSelectorOptions} onToggle={handleDatabaseSessionSelect} />
            </div>
          )}
        </div>
      )}
      {contextBootstrapProps && <WorkerCanonicalSessionBootstrapBoundary {...contextBootstrapProps} />}
      {isExplorerViewMode ? (
        renderExplorerViewMode()
      ) : (
        <>
          <form onSubmit={handleSubmit}>
            <div className={styles.formSection}>
              {hasUploadedFileSources ? (
                <div className={styles.titleInputRow}>
                  <Input
                    type="text"
                    value={surveyTitle}
                    onChange={(event: React.ChangeEvent<HTMLInputElement>) => setSurveyTitle(event.target.value)}
                    placeholder={tr('Title')}
                    className={styles.titleInput}
                    data-testid={E2E_TESTIDS.DATABASE_TITLE_INPUT}
                  />
                </div>
              ) : null}

              <div className={styles.textInputGroup}>
                {/* Keep dictation and rewrite on the same session as Context, including local overrides. */}
                <AudioInput
                  {...aiRequestOptions}
                  dataTestId="ce-context-text-input"
                  disabled={!!contextBootstrapProps}
                  placeholder={
                    transcriptMode
                      ? tr('Speak to capture transcript or Paste Text...')
                      : tr('Speak or type text here...')
                  }
                  recordingDisabled={transcriptMode}
                  longFormMode={transcriptMode}
                  showRecorderControlsInTextbox={transcriptMode}
                  showRecordingTimerInTextbox={transcriptMode}
                  enableDownloads={transcriptMode}
                  updateFunction={(val: string) => setPastedText(val)}
                  toggleEncryption={(bool: boolean) => setTextEncrypted(bool)}
                  value={pastedText}
                  encrypted={textEncrypted}
                  hideEncryption={hideEncryption}
                  style={SURVEY_GENERATOR_TEXT_INPUT_STYLE}
                />
              </div>

              <div className={styles.addSourceControls}>
                <div className={styles.urlInputContainer}>
                  <Input
                    type="url"
                    placeholder={tr('Add URL')}
                    value={additionalUrlInput}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      setAdditionalUrlInput(e.target.value);
                      setImagePickerStatusText('');
                      setImagePickerStatusTone('default');
                    }}
                    onKeyDown={handleUrlKeyDown}
                    className={styles.urlInputField}
                  />
                  <CompactImageChooser
                    className={styles.inlineImageChooser}
                    rootTestId={E2E_TESTIDS.DATABASE_IMAGE_CHOOSER}
                    pasteButtonTestId={E2E_TESTIDS.DATABASE_IMAGE_PASTE}
                    uploadButtonTestId={E2E_TESTIDS.DATABASE_IMAGE_UPLOAD}
                    fileInputTestId={E2E_TESTIDS.DATABASE_IMAGE_FILE_INPUT}
                    showUrlModeButton={false}
                    isUrlMode={false}
                    isUploadMode
                    showUrlInput={false}
                    onPaste={handleImagePickerPaste}
                    onUploadClick={handleImagePickerUploadClick}
                    onFileChange={handleAdditionalSourceUpload}
                    fileInputRef={imagePickerInputRef}
                    accept={SUPPORTED_SOURCE_UPLOAD_ACCEPT}
                    multiple
                    uploadAriaLabel={tr('Upload file or image')}
                  />
                  <button
                    type="button"
                    className={styles.internalUrlAddBtn}
                    onClick={addAdditionalUrl}
                    disabled={!additionalUrlInput.trim()}
                    title={tr('Add URL')}
                  >
                    <FontAwesomeIcon icon={faPlus} />
                  </button>
                </div>

                {hasTranscriptModeInput && (
                  <div
                    className={buildSurveyGeneratorTranscriptToggleClassName(styles, transcriptMode)}
                    onClick={handleTranscriptModeToggle}
                    title={tr('Summarize the transcript before drafting questions from it.')}
                    data-testid="transcript-mode-toggle"
                  >
                    <FontAwesomeIcon icon={transcriptMode ? faCheckSquare : faSquare} className={styles.checkboxIcon} />
                    <span>{tr('Transcript')}</span>
                  </div>
                )}

                {transcriptMode && (
                  <div
                    className={buildSurveyGeneratorTranscriptToggleClassName(styles, uploadSummaryToArweave)}
                    onClick={() => setUploadSummaryToArweave(!uploadSummaryToArweave)}
                    title={tr(
                      'If checked, the summary is uploaded to Arweave, where it is public and permanent, and attached as a document. If unchecked, it goes only to the AI that drafts the questions.',
                    )}
                  >
                    <FontAwesomeIcon
                      icon={uploadSummaryToArweave ? faCheckSquare : faSquare}
                      className={styles.checkboxIcon}
                    />
                    <span>{tr('Upload Summary')}</span>
                  </div>
                )}

                {transcriptMode && uploadSummaryToArweave && (
                  <div
                    className={buildSurveyGeneratorTranscriptToggleClassName(styles, encryptSummary)}
                    onClick={() => setEncryptSummary(!encryptSummary)}
                    title={tr("The upload can't encrypt yet, so while this is ticked the summary isn't uploaded.")}
                  >
                    <FontAwesomeIcon icon={encryptSummary ? faCheckSquare : faSquare} className={styles.checkboxIcon} />
                    <span>{tr('Encrypt Summary')}</span>
                  </div>
                )}
              </div>

              {imagePickerStatusText ? (
                <div
                  className={`${styles.imagePickerStatus} ${
                    imagePickerStatusTone === 'error' ? styles.imagePickerStatusError : ''
                  }`}
                  role={imagePickerStatusTone === 'error' ? 'alert' : 'status'}
                >
                  {imagePickerStatusTone === 'error' ? <FontAwesomeIcon icon={faExclamationCircle} /> : null}
                  <span>{imagePickerStatusText}</span>
                </div>
              ) : null}

              {(additionalSources.length > 0 ||
                shouldShowSaveExtraSourcesControl ||
                (transcriptMode && uploadSummaryToArweave && encryptSummary)) && (
                <div className={styles.additionalContextSection}>
                  {queuedPhotoSources.length > 0 && (
                    <div className={styles.photoCardGrid}>
                      {queuedPhotoSources.map((item) => {
                        const statusKey = toStr(item?.analysisStatus || 'queued')
                          .trim()
                          .toLowerCase();
                        const statusLabel = getPhotoStatusLabel(item);
                        const analysisBodyId = `database-photo-analysis-${item?.id || 'unknown'}`;
                        const hasExpandedAnalysis =
                          statusKey === 'ready' && item?.analysisExpanded && toStr(item?.analysisText).trim();

                        return (
                          <div
                            key={item?.id}
                            className={styles.photoCard}
                            data-testid={E2E_TESTIDS.DATABASE_PHOTO_SOURCE_CARD}
                            data-ce-source-id={item?.id}
                          >
                            <button
                              type="button"
                              onClick={() => removeAdditionalSource(item?.id)}
                              className={styles.photoRemoveBtn}
                              aria-label={tr('Remove photo {name}', { name: item?.name || '' }).trim()}
                            >
                              ×
                            </button>

                            <div className={styles.photoCardTop}>
                              <div className={styles.photoPreviewFrame}>
                                <QueuedPhotoPreview file={item?.value} photoName={item?.name} sourceId={item?.id} />
                              </div>

                              <div className={styles.photoCardMeta}>
                                <div className={styles.photoName} title={item?.name}>
                                  {item?.name}
                                </div>
                                <div className={styles.photoCardStatusRow}>
                                  {statusKey === 'ready' ? (
                                    <button
                                      type="button"
                                      className={buildSurveyGeneratorPhotoStatusToggleClassName(styles)}
                                      onClick={() => togglePhotoAnalysisExpanded(item?.id)}
                                      aria-expanded={Boolean(item?.analysisExpanded)}
                                      aria-controls={analysisBodyId}
                                      data-testid={E2E_TESTIDS.DATABASE_PHOTO_SOURCE_ANALYSIS_TOGGLE}
                                      data-ce-source-id={item?.id}
                                    >
                                      <span>{PHOTO_ANALYSIS_STATUS_LABELS.ready}</span>
                                      <FontAwesomeIcon icon={item?.analysisExpanded ? faCaretUp : faCaretDown} />
                                    </button>
                                  ) : (
                                    <span className={buildSurveyGeneratorPhotoStatusChipClassName(styles, statusKey)}>
                                      {statusKey === 'error' ? PHOTO_ANALYSIS_STATUS_LABELS.error : statusLabel}
                                    </span>
                                  )}
                                </div>
                                {statusKey === 'error' && toStr(item?.analysisError).trim() ? (
                                  <div className={styles.photoErrorText}>{item.analysisError}</div>
                                ) : null}
                              </div>
                            </div>

                            {hasExpandedAnalysis ? (
                              <div
                                id={analysisBodyId}
                                className={styles.photoAnalysisBody}
                                data-testid={E2E_TESTIDS.DATABASE_PHOTO_SOURCE_ANALYSIS_BODY}
                                data-ce-source-id={item?.id}
                              >
                                {item.analysisText}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {queuedNonPhotoSources.length > 0 && (
                    <ul className={styles.sourceList}>
                      {queuedNonPhotoSources.map((item) => (
                        <li key={item?.id} className={styles.sourceItem}>
                          <span className={styles.sourceTypeLabel}>[{item.type}]</span>
                          <div className={styles.sourceMeta}>
                            <span className={styles.sourceName}>{item.name}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeAdditionalSource(item?.id)}
                            className={styles.removeSourceBtn}
                            aria-label={tr('Remove {type} {name}', {
                              type: item?.type || tr('source'),
                              name: item?.name || '',
                            }).trim()}
                          >
                            ×
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  {shouldShowSaveExtraSourcesControl && (
                    <div className={styles.docSaveRow}>
                      <label className={styles.docSaveToggle} htmlFor={E2E_TESTIDS.DATABASE_SAVE_DOCS_TOGGLE}>
                        <input
                          id={E2E_TESTIDS.DATABASE_SAVE_DOCS_TOGGLE}
                          type="checkbox"
                          checked={saveExtraSourcesToDocLibrary}
                          onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
                            setSaveExtraSourcesToDocLibrary(event.target.checked);
                            if (!event.target.checked) {
                              setShowSaveDocAudienceMenu(false);
                            }
                          }}
                          data-testid={E2E_TESTIDS.DATABASE_SAVE_DOCS_TOGGLE}
                        />
                        <span>
                          {tr('Add to {session} when generating questions', { session: docSaveSessionLabel })}
                        </span>
                      </label>

                      <div className={styles.docSaveAudienceWrap}>
                        {usesWorkerNativeDocStorage ? (
                          <span
                            className={styles.docSaveSessionBadge}
                            data-testid={E2E_TESTIDS.DATABASE_SAVE_DOCS_AUDIENCE_BUTTON}
                            data-ce-doc-save-audience="session"
                            aria-label={tr('Session context visibility: {audience}', { audience: docSaveSessionLabel })}
                            title={tr('Stored in {session}', { session: docSaveSessionLabel })}
                          >
                            <FontAwesomeIcon icon={faLock} />
                            <span>{docSaveSessionLabel}</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className={styles.docSaveAudienceButton}
                            onClick={() => setShowSaveDocAudienceMenu((value: boolean) => !value)}
                            data-testid={E2E_TESTIDS.DATABASE_SAVE_DOCS_AUDIENCE_BUTTON}
                            data-ce-doc-save-audience={saveDocAudience}
                            aria-label={tr('Session context visibility: {audience}', {
                              audience: saveDocAudienceLabel,
                            })}
                            aria-haspopup="menu"
                            aria-expanded={showSaveDocAudienceMenu}
                            title={tr('Session context visibility: {audience}', { audience: saveDocAudienceLabel })}
                          >
                            <FontAwesomeIcon icon={faLock} />
                          </button>
                        )}

                        {!usesWorkerNativeDocStorage && showSaveDocAudienceMenu && (
                          <div
                            className={styles.docSaveAudienceMenu}
                            data-testid={E2E_TESTIDS.DATABASE_SAVE_DOCS_AUDIENCE_MENU}
                          >
                            <button
                              type="button"
                              className={buildSurveyGeneratorDocSaveAudienceOptionClassName(
                                styles,
                                saveDocAudience === 'self',
                              )}
                              onClick={() => {
                                setSaveDocAudience('self');
                                setShowSaveDocAudienceMenu(false);
                              }}
                              data-testid={E2E_TESTIDS.DATABASE_SAVE_DOCS_AUDIENCE_SELF}
                            >
                              <FontAwesomeIcon icon={faLock} />
                              <span>{tr('only me')}</span>
                            </button>

                            {docSaveSessionAudienceAvailable ? (
                              <button
                                type="button"
                                className={buildSurveyGeneratorDocSaveAudienceOptionClassName(
                                  styles,
                                  saveDocAudience === 'session',
                                )}
                                onClick={() => {
                                  setSaveDocAudience('session');
                                  setShowSaveDocAudienceMenu(false);
                                }}
                                data-testid={E2E_TESTIDS.DATABASE_SAVE_DOCS_AUDIENCE_SESSION}
                              >
                                <FontAwesomeIcon icon={faLock} />
                                <span>{docSaveSessionLabel}</span>
                              </button>
                            ) : (
                              <div className={styles.docSaveAudienceNote}>
                                {tr('{session} has no shared document audience. Saves stay private to your wallet.', {
                                  session: docSaveSessionLabel,
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {queuedPhotoSources.length > 0 ? (
                        <label className={styles.docSaveToggle} htmlFor={E2E_TESTIDS.DATABASE_LIBRARY_ANALYZE_TOGGLE}>
                          <input
                            id={E2E_TESTIDS.DATABASE_LIBRARY_ANALYZE_TOGGLE}
                            type="checkbox"
                            checked={analyzeBeforeLibraryUpload}
                            onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                              setAnalyzeBeforeLibraryUpload(event.target.checked)
                            }
                            data-testid={E2E_TESTIDS.DATABASE_LIBRARY_ANALYZE_TOGGLE}
                          />
                          <span>{tr('Analyze images before upload')}</span>
                        </label>
                      ) : null}
                    </div>
                  )}

                  {transcriptMode && uploadSummaryToArweave && encryptSummary && (
                    <div className={styles.litGateRow}>
                      <SBTSelector
                        id="summary-encryption"
                        label={tr('SBTs that can decrypt the summary')}
                        selectedSBTs={summaryGateSBTs}
                        onAddSBT={(sbt: SurveyGeneratorSbtSelection) => setSummaryGateSBTs((prev) => [...prev, sbt])}
                        onRemoveSBT={(address: string) =>
                          setSummaryGateSBTs((prev) =>
                            prev.filter(
                              (item) =>
                                String(item.address || '').toLowerCase() !== String(address || '').toLowerCase(),
                            ),
                          )
                        }
                        network={network}
                        sessionSlug={resolvedSessionSlug || ''}
                        defaultFeaturedSBTs={resolvedSessionConfig?.defaultFeaturedSBTs || []}
                        enableGroupSelect
                        variant="create"
                      />
                      <FormGroup className={styles.litGateMode}>
                        <Label>{tr('Gate mode')}</Label>
                        <Input
                          type="select"
                          value={summaryGateMode}
                          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                            setSummaryGateMode(e.target.value as SurveyGeneratorGateMode)
                          }
                        >
                          <option value="any">{tr('Any (OR)')}</option>
                          <option value="all">{tr('All (AND)')}</option>
                        </Input>
                      </FormGroup>
                    </div>
                  )}

                  {transcriptMode &&
                    uploadSummaryToArweave &&
                    encryptSummary &&
                    summaryGateSBTs.length === 0 &&
                    summaryGateAddresses.length === 0 && (
                      <div className={styles.encryptionWarning}>
                        {tr('Select at least one SBT to encrypt the summary.')}
                      </div>
                    )}
                </div>
              )}
            </div>

            {shouldShowQuestionConfiguration ? (
              <>
                <div className={styles.formSection}>
                  <h3 className={styles.sectionTitle}>{tr('Types')}</h3>

                  <div className={styles.questionTypeGrid}>
                    <div
                      className={buildSurveyGeneratorTypeButtonClassName(styles, questionTypes.binary)}
                      onClick={() => toggleQuestionType('binary')}
                    >
                      <div className={styles.typeTitle}>{tr('Binary')}</div>
                      <div className={styles.typePreviewRow}>
                        <span className={buildSurveyGeneratorTypePillClassName(styles, 'agree')}>{tr('Agree')}</span>
                        <span className={buildSurveyGeneratorTypePillClassName(styles, 'unsure')}>{tr('Unsure')}</span>
                        <span className={buildSurveyGeneratorTypePillClassName(styles, 'disagree')}>
                          {tr('Disagree')}
                        </span>
                      </div>
                    </div>

                    <div
                      className={buildSurveyGeneratorTypeButtonClassName(styles, questionTypes.multichoice)}
                      onClick={() => toggleQuestionType('multichoice')}
                    >
                      <div className={styles.typeTitle}>{tr('Multichoice')}</div>
                      <div className={styles.typePreviewRow}>
                        <span className={styles.pill}>{tr('Opt 1')}</span>
                        <span className={styles.pill}>{tr('Opt 2')}</span>
                        <span className={styles.pill}>{tr('Opt 3')}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      className={buildSurveyGeneratorTypeButtonClassName(styles, questionTypes.quadratic)}
                      onClick={() => toggleQuestionType('quadratic')}
                      aria-pressed={!!questionTypes.quadratic}
                    >
                      <div className={styles.typeTitle}>{tr('Quadratic')}</div>
                      <div className={styles.quadraticPreview} aria-hidden="true">
                        <span />
                        <span />
                        <span />
                        <span />
                      </div>
                    </button>
                    <div
                      className={buildSurveyGeneratorTypeButtonClassName(styles, questionTypes.rating)}
                      onClick={() => toggleQuestionType('rating')}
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
                    </div>

                    <div
                      className={buildSurveyGeneratorTypeButtonClassName(styles, questionTypes.freeform)}
                      onClick={() => toggleQuestionType('freeform')}
                    >
                      <div className={styles.typeTitle}>{tr('Freeform')}</div>
                      <div className={styles.freeformPreview} aria-hidden="true">
                        {tr('Write an answer...')}
                      </div>
                    </div>
                  </div>
                </div>

                {!selectedQuestionTypes.length && (
                  <div
                    id={questionTypeHintId}
                    role="status"
                    className={styles.error}
                    style={SURVEY_GENERATOR_ERROR_STYLE}
                  >
                    {tr('Select at least one question type before generating.')}
                  </div>
                )}
                <div className={styles.formSection}>
                  <div className={styles.countControlRow} role="group" aria-label={tr('Number of questions')}>
                    <span className={styles.countInlineLabel} aria-hidden="true">
                      {tr('# Questions')}
                    </span>
                    <div
                      className={styles.countReadout}
                      aria-label={tr('Number of questions: {count}', { count })}
                      data-testid={E2E_TESTIDS.DATABASE_QUESTION_COUNT_VALUE}
                      aria-live="polite"
                      aria-atomic="true"
                    >
                      <span>{count}</span>
                    </div>
                    <Button
                      type="button"
                      color="secondary"
                      className={styles.countAdjustButton}
                      onClick={() => adjustQuestionCount(-QUESTION_COUNT_STEP)}
                      disabled={count <= MIN_QUESTION_COUNT || loading}
                      aria-label={tr('Decrease question count')}
                      data-testid={E2E_TESTIDS.DATABASE_QUESTION_COUNT_DECREMENT}
                    >
                      -
                    </Button>
                    <Button
                      type="button"
                      color="secondary"
                      className={styles.countAdjustButton}
                      onClick={() => adjustQuestionCount(QUESTION_COUNT_STEP)}
                      disabled={count >= MAX_QUESTION_COUNT || loading}
                      aria-label={tr('Increase question count')}
                      data-testid={E2E_TESTIDS.DATABASE_QUESTION_COUNT_INCREMENT}
                    >
                      +
                    </Button>
                  </div>
                </div>
              </>
            ) : null}

            {(shouldShowGenerateButton || shouldShowAddToSessionButton) && (
              <div className={styles.actionRow}>
                {shouldShowGenerateButton ? (
                  <Button
                    type="submit"
                    className={styles.generateButton}
                    disabled={loading || !selectedQuestionTypes.length}
                    aria-describedby={!selectedQuestionTypes.length ? questionTypeHintId : undefined}
                  >
                    {loading && activeAction === 'generate' ? (
                      <>
                        {isTranscribing
                          ? tr('Transcribing... {seconds}s', { seconds: waitingSeconds })
                          : tr('Processing... {seconds}s', { seconds: waitingSeconds })}{' '}
                        <FontAwesomeIcon icon={faSpinner} spin />
                      </>
                    ) : (
                      tr('Generate Questions')
                    )}
                  </Button>
                ) : null}
                {shouldShowAddToSessionButton ? (
                  <Button
                    type="button"
                    className={styles.libraryButton}
                    onClick={handleAddSourcesToSession}
                    disabled={loading}
                    data-testid={E2E_TESTIDS.DATABASE_ADD_LIBRARY_BUTTON}
                  >
                    {loading && activeAction === 'library' ? (
                      <>
                        {tr('Adding... {seconds}s', { seconds: waitingSeconds })}{' '}
                        <FontAwesomeIcon icon={faSpinner} spin />
                      </>
                    ) : (
                      tr('Add to {session}', { session: docSaveSessionLabel })
                    )}
                  </Button>
                ) : null}
              </div>
            )}
          </form>

          {sourceWarnings.length > 0 && (
            <div role="status" className={styles.error} style={SURVEY_GENERATOR_ERROR_STYLE}>
              {sourceWarnings.join(' ')}
            </div>
          )}
          {noneFound && !loading ? (
            <div role="status">{tr('No questions: nothing in this source clearly supports one.')}</div>
          ) : null}
          {error && !loading && (
            <div className={styles.error} style={SURVEY_GENERATOR_ERROR_STYLE}>
              {error}
            </div>
          )}

          <div className={styles.aiPromptSection}>
            <button type="button" className={styles.aiPromptToggleBtn} onClick={toggleAIPrompt}>
              {showAIPrompt ? tr('Hide AI Prompt') : tr('Show AI Prompt')}
              <FontAwesomeIcon
                icon={showAIPrompt ? faCaretUp : faCaretDown}
                style={SURVEY_GENERATOR_AI_PROMPT_ICON_STYLE}
              />
            </button>

            {showAIPrompt && (
              <div className={styles.aiPromptWrapper}>
                <button
                  type="button"
                  className={buildSurveyGeneratorAiPromptCopyClassName(styles, aiPromptCopySuccess)}
                  onClick={copyAIPromptToClipboard}
                  title={tr('Copy prompt')}
                >
                  <FontAwesomeIcon icon={aiPromptCopySuccess ? faCheck : faClipboard} />
                </button>
                <div className={styles.aiPromptHeader}>
                  <strong>{tr('AI Prompt — {model}', { model: aiPromptModelLabel })}</strong>
                </div>
                <div className={styles.aiPromptMeta}>
                  {tr('Variables: ')}
                  <PromptStandInList prompt={aiPromptText || ''} className={styles.aiVar} />
                </div>
                <div className={styles.jsonDisplayWrapper}>
                  <pre className={styles.jsonDisplay}>
                    <PromptText prompt={aiPromptText || tr('(Prompt not available)')} className={styles.aiVar} />
                  </pre>
                </div>
              </div>
            )}
          </div>
        </>
      )}
      {/* A generated editor owns its unsaved edits. Keep it mounted when the library is visible. */}
      {renderCreateSurveyComponent()}
    </div>
  );
}

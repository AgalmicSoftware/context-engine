import type {
  SurveyWriteDeps,
  SurveyWriteContract,
  SurveyWriteSigner,
  SurveyWriteContext,
} from './contractScripts.types.js';
type WriteMethods = ThisType<SurveyWriteContext> & Record<string, (...args: never[]) => unknown>;
import { resolveSessionCapabilityProjection } from '../session/sessionCapabilityProjection';
import { resolveWorkerCanonicalSessionIdHex } from '../session/sessionWorkerDiscovery';
import { readStoredAnswersUploadProblem } from '../survey/answerSizeBudget';
import { recoverTerminalSnapshot } from '../../../../shared/questions/surveySnapshot.mjs';
import { mergeSurveyResponseSnapshot } from '../survey/surveyResponseSnapshot';
import { tr } from '../i18n/translate';
import { withQuestionContentHash } from '../shared/questionUtils.mjs';

type ProviderName = unknown;
type GroupKeyOrConfig = unknown;
type Bytes32Input = string | number | null | undefined;
type MetadataPayload = Record<string, unknown>;
type PayloadPointerUpload = {
  pointerBytes: string;
  arweaveTxId?: unknown;
  storageRef?: unknown;
};

const toMetadataPayload = (value: MetadataPayload | null | undefined): MetadataPayload => value || {};
const ID_PRECHECK_TIMEOUT_MS = 10_000;
const SURVEY_COPY_RECHECK_LIMIT = 2;
// Answers a Worker stores at once in one Submit. Each question's versions still go one after another.
export const WORKER_ANSWER_UPLOAD_CONCURRENCY = 4;

export const createContractScriptsSurveyWriteMethods = <
  TContract extends SurveyWriteContract,
  TSigner extends SurveyWriteSigner,
  TReadProvider = never,
>(
  deps: SurveyWriteDeps<TContract, TSigner, TReadProvider>,
) => {
  const {
    ARWEAVE_ACTIVE,
    GAS_FALLBACKS,
    STORAGE_RESOURCE_KEYS,
    SURVEYS,
    attachStorageRefCompatibilityFields,
    clearReadCachesForGroup,
    getSessionAddresses,
    getSurveysReadProviderForSession,
    resolveArweaveUploadOpts,
    refreshSessionRegistryFieldsCache,
    contractsLog,
    cryptoUtils,
    ethers,
    hasNonZeroHashValue,
    isCloudflareStorageResource,
    memoizedResolveSession,
    normalizeSessionNameFields,
    normalizeSessionSlug,
    notifyUserFacingTransactionError,
    resolveSession,
    resolveStorageSessionSlug,
    resolveTxGasOverrides,
    rpcLog,
    sendContractWriteViaProvider,
    uploadJsonPayloadForContractPointer,
    utils,
    validateNoLockedPlaintextInPayload,
  } = deps;

  // The host can supply wallet adapters; the configured constructor validates them.
  const createSurveyContract = (address: string, provider: TSigner | TReadProvider): TContract =>
    new ethers.Contract(address, SURVEYS, provider);

  const assertNonZeroBytes32 = (value: unknown, label: string): void => {
    if (!utils.isHexString(value, 32)) {
      throw new Error(`${label} is not a bytes32.`);
    }
    if (!hasNonZeroHashValue(value)) {
      throw new Error(`${label} cannot be zero.`);
    }
  };

  // Surveys.sol reverts when a survey or question id already exists, so learn
  // that from its public view getters before paying for uploads. A failed read
  // is not proof either way: the transaction still enforces uniqueness.
  const assertIdsNotPublished = async ({
    addr,
    cfg,
    groupKeyOrCfg,
    chainId,
    surveyId = '',
    questionIds,
  }: {
    addr: string;
    cfg: unknown;
    groupKeyOrCfg: GroupKeyOrConfig;
    chainId: unknown;
    surveyId?: string;
    questionIds: string[];
  }): Promise<void> => {
    let surveyHash: unknown = null;
    let questionHashes: unknown[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const provider = getSurveysReadProviderForSession!(groupKeyOrCfg, cfg, chainId);
      if (!provider) return;
      const SurveyContract = createSurveyContract(addr, provider) as TContract & {
        surveyHashes(id: string): Promise<unknown>;
        questionHashes(id: string): Promise<unknown>;
      };
      [surveyHash, questionHashes] = await Promise.race([
        Promise.all([
          surveyId ? SurveyContract.surveyHashes(surveyId) : null,
          Promise.all(questionIds.map((id) => SurveyContract.questionHashes(id))),
        ]),
        new Promise<never>((_, reject) => {
          // i18n-ignore: caught and logged only, never shown
          timer = setTimeout(() => reject(new Error('Survey id pre-check timed out.')), ID_PRECHECK_TIMEOUT_MS);
        }),
      ]);
    } catch (error: unknown) {
      contractsLog.warn('Survey id pre-check unavailable; the transaction will still enforce unique ids.', error);
      return;
    } finally {
      clearTimeout(timer);
    }
    const fail = (message: string): never => {
      throw Object.assign(new Error(message), { resetSubmitProgress: true });
    };
    if (hasNonZeroHashValue(surveyHash)) {
      fail(tr('This survey is already published on-chain. Change its title or documents to publish a new survey.'));
    }
    const publishedIndex = questionHashes.findIndex((hash) => hasNonZeroHashValue(hash));
    if (publishedIndex !== -1) {
      fail(
        tr('Question {number} is already published on-chain. Edit its text or options, or remove it, then try again.', {
          number: publishedIndex + 1,
        }),
      );
    }
  };

  return {
    addSurveyWithQuestions: async function (
      providerName: ProviderName,
      surveyId: Bytes32Input,
      surveyData: MetadataPayload | null | undefined,
      questionIds: Bytes32Input[],
      questionDataArray: Array<MetadataPayload | null | undefined>,
      groupKeyOrCfg: GroupKeyOrConfig = null,
    ) {
      if (providerName === 'none') {
        throw new Error('addSurveyWithQuestions requires a signer-capable provider (not read-only).');
      }

      const providerLocation = this.getProviderLocation(providerName);
      const ethersProvider = new ethers.providers.Web3Provider(providerLocation, 'any');
      const signer = ethersProvider.getSigner();

      // Group-aware address resolution (no hard-coded fallback)
      const cfg = memoizedResolveSession!(groupKeyOrCfg === undefined ? '' : groupKeyOrCfg);
      const gAddrs = getSessionAddresses!(cfg);
      const addr = gAddrs.surveys?.address;
      if (!addr) {
        const slug = normalizeSessionSlug(typeof groupKeyOrCfg === 'string' ? groupKeyOrCfg : cfg?.slug || '');
        throw new Error(
          `[addSurveyWithQuestions] Missing surveys contract address for session slug "${slug || 'general'}".`,
        );
      }
      let surveyPayloadUpload: PayloadPointerUpload | null = null;
      const questionPayloadUploads: PayloadPointerUpload[] = [];

      // Normalize IDs to bytes32
      const ensureHash = (v: Bytes32Input) => {
        try {
          if (cryptoUtils && typeof cryptoUtils.hashIdentifier === 'function') return cryptoUtils.hashIdentifier(v);
        } catch {}
        try {
          if (utils.isHexString(v, 32)) return String(v).toLowerCase();
        } catch {}
        const s = v == null ? '' : String(v);
        return s.trim() === '' ? ethers.constants.HashZero : utils.id(s);
      };

      const sId = ensureHash(surveyId);
      const qIds32 = (Array.isArray(questionIds) ? questionIds : []).map(ensureHash);

      assertNonZeroBytes32(sId, 'addSurveyWithQuestions: surveyId');
      qIds32.forEach((id: string, i: number) => {
        assertNonZeroBytes32(id, `addSurveyWithQuestions: questionIds[${i}]`);
      });
      await assertIdsNotPublished({
        addr,
        cfg,
        groupKeyOrCfg,
        chainId: gAddrs.surveys?.chainId || cfg?.networkChainId,
        surveyId: sId,
        questionIds: qIds32,
      });

      // One account for the uploads and the write that points at them.
      const account = await signer.getAddress().catch(() => '');
      const canUseSessionStorage =
        isCloudflareStorageResource(cfg, STORAGE_RESOURCE_KEYS.SURVEYS) ||
        isCloudflareStorageResource(cfg, STORAGE_RESOURCE_KEYS.QUESTIONS);
      if (ARWEAVE_ACTIVE || canUseSessionStorage) {
        // Safety net: inject sessionName/sessionSlug if caller omitted it
        const _sessionName = String(cfg?.sessionName || cfg?.slug || '' || '');
        const _sessionSlug = resolveStorageSessionSlug(groupKeyOrCfg, cfg);
        const _sessionMetadataOptions = _sessionSlug ? { sessionSlug: _sessionSlug } : {};
        const surveyDataToUpload = normalizeSessionNameFields!(
          {
            ...toMetadataPayload(surveyData),
          },
          _sessionName,
          _sessionMetadataOptions,
        );

        // With random question IDs a readable question carries its content hash; any other session's is unchanged.
        const qArrayToUpload = (Array.isArray(questionDataArray) ? questionDataArray : []).map((q) =>
          withQuestionContentHash(
            cfg,
            normalizeSessionNameFields!(
              {
                ...toMetadataPayload(q),
              },
              _sessionName,
              _sessionMetadataOptions,
            ) as Record<string, unknown>,
          ),
        );

        validateNoLockedPlaintextInPayload(surveyDataToUpload, {
          family: 'survey_metadata',
          path: 'survey metadata',
        });
        qArrayToUpload.forEach((questionData, index) => {
          validateNoLockedPlaintextInPayload(questionData, {
            family: 'question_metadata',
            path: `question metadata[${index}]`,
          });
        });

        const arweaveUploadOpts = await resolveArweaveUploadOpts(groupKeyOrCfg, {
          providerLike: ethersProvider,
          signer,
        });
        surveyPayloadUpload = await uploadJsonPayloadForContractPointer({
          payload: surveyDataToUpload,
          resource: STORAGE_RESOURCE_KEYS.SURVEYS,
          groupKeyOrCfg,
          cfg,
          arweaveUploadOpts,
          storageContext: {
            account,
            providerLike: ethersProvider,
          },
        });

        for (let questionData of qArrayToUpload) {
          const questionPayloadUpload = await uploadJsonPayloadForContractPointer({
            payload: questionData,
            resource: STORAGE_RESOURCE_KEYS.QUESTIONS,
            groupKeyOrCfg,
            cfg,
            arweaveUploadOpts,
            storageContext: {
              account,
              providerLike: ethersProvider,
            },
          });
          questionPayloadUploads.push(questionPayloadUpload);
        }
      } else {
        throw new Error(tr('Payload uploads are disabled; cannot create survey/questions.'));
      }

      if (!surveyPayloadUpload) {
        throw new Error(tr('Survey payload upload did not return a storage pointer.'));
      }

      const surveyArweaveHashBytes = surveyPayloadUpload.pointerBytes;
      const questionArweaveHashesBytes = questionPayloadUploads.map((upload) => upload.pointerBytes);
      assertNonZeroBytes32(surveyArweaveHashBytes, 'addSurveyWithQuestions: survey content hash');
      questionArweaveHashesBytes.forEach((hash, index) => {
        assertNonZeroBytes32(hash, `addSurveyWithQuestions: question content hashes[${index}]`);
      });
      const SurveyContract = createSurveyContract(addr, signer);

      // i18n-ignore: log label
      rpcLog!('RPC Call (Tx):', {
        function: 'addSurveyWithQuestions',
        method: 'SurveyContract.addSurvey',
        params: {
          surveyId: sId,
          surveyArweaveHashBytes,
          questionIdsCount: qIds32.length,
          questionArweaveHashesBytesCount: questionArweaveHashesBytes.length,
        },
      });

      const txOverrides = await resolveTxGasOverrides!({
        contract: SurveyContract,
        method: 'addSurvey',
        args: [sId, surveyArweaveHashBytes, qIds32, questionArweaveHashesBytes],
        fallbackGasLimit: String(GAS_FALLBACKS!.addSurvey!(qIds32.length)),
        minEstimate: '80000',
        logLabel: 'addSurveyWithQuestions',
        preferFallbackGasLimit: true,
      });
      try {
        const { receipt } = await sendContractWriteViaProvider!({
          signingProvider: providerLocation,
          ethersProvider,
          signer,
          expectedFrom: account,
          contract: SurveyContract,
          expectedChainId: gAddrs.surveys?.chainId || cfg?.networkChainId,
          expectedEvent: 'SurveyAdded',
          method: 'addSurvey',
          args: [sId, surveyArweaveHashBytes, qIds32, questionArweaveHashesBytes],
          txOverrides,
          rpcFunction: 'addSurveyWithQuestions',
          revertMessage: tr('{method} transaction reverted on-chain.', { method: 'addSurveyWithQuestions' }),
        });
        clearReadCachesForGroup!(groupKeyOrCfg);
        const surveyStorageRef = surveyPayloadUpload.storageRef;
        const uploadedQuestions = qIds32.map((id: string, index: number) =>
          attachStorageRefCompatibilityFields!(
            {
              questionId: id,
              arweaveTxId: questionPayloadUploads[index]?.arweaveTxId || '',
              storageRef: questionPayloadUploads[index]?.storageRef || null,
              resource: STORAGE_RESOURCE_KEYS.QUESTIONS,
            },
            { resource: STORAGE_RESOURCE_KEYS.QUESTIONS },
          ),
        );
        return {
          receipt,
          ...(surveyPayloadUpload.arweaveTxId ? { surveyArweaveTxId: surveyPayloadUpload.arweaveTxId } : {}),
          ...(surveyStorageRef ? { surveyStorageRef } : {}),
          uploadedQuestions,
        };
      } catch (error: unknown) {
        notifyUserFacingTransactionError!(error);
        throw error;
      }
    },

    addQuestions: async function (
      providerName: ProviderName,
      questionIds: Bytes32Input[],
      questionDataArray: Array<MetadataPayload | null | undefined>,
      surveyIds: Bytes32Input[],
      groupKeyOrCfg: GroupKeyOrConfig = null,
    ) {
      if (providerName === 'none') {
        throw new Error('addQuestions requires a signer-capable provider (not read-only).');
      }

      const providerLocation = this.getProviderLocation(providerName);
      const ethersProvider = new ethers.providers.Web3Provider(providerLocation, 'any');
      const signer = ethersProvider.getSigner();

      // Group-aware address resolution (no hard-coded fallback)
      const cfg = memoizedResolveSession!(groupKeyOrCfg === undefined ? '' : groupKeyOrCfg);
      const gAddrs = getSessionAddresses!(cfg);
      const addr = gAddrs.surveys?.address;
      if (!addr) {
        const slug = normalizeSessionSlug(typeof groupKeyOrCfg === 'string' ? groupKeyOrCfg : cfg?.slug || '');
        throw new Error(`[addQuestions] Missing surveys contract address for session slug "${slug || 'general'}".`);
      }
      const questionPayloadUploads: PayloadPointerUpload[] = [];

      // Normalize IDs to bytes32
      const ensureHash = (v: Bytes32Input) => {
        try {
          if (cryptoUtils && typeof cryptoUtils.hashIdentifier === 'function') return cryptoUtils.hashIdentifier(v);
        } catch {}
        try {
          if (utils.isHexString(v, 32)) return String(v).toLowerCase();
        } catch {}
        const s = v == null ? '' : String(v);
        return s.trim() === '' ? ethers.constants.HashZero : utils.id(s);
      };

      const qIds32 = (Array.isArray(questionIds) ? questionIds : []).map(ensureHash);
      const sIds32 = (Array.isArray(surveyIds) ? surveyIds : []).map(ensureHash);

      qIds32.forEach((id: string, i: number) => {
        assertNonZeroBytes32(id, `addQuestions: questionIds[${i}]`);
      });
      sIds32.forEach((id: string, i: number) => {
        if (!utils.isHexString(id, 32)) throw new Error(`addQuestions: surveyIds[${i}] is not a bytes32.`);
      });
      await assertIdsNotPublished({
        addr,
        cfg,
        groupKeyOrCfg,
        chainId: gAddrs.surveys?.chainId || cfg?.networkChainId,
        questionIds: qIds32,
      });

      // One account for the uploads and the write that points at them.
      const account = await signer.getAddress().catch(() => '');
      const canUseSessionStorage = isCloudflareStorageResource(cfg, STORAGE_RESOURCE_KEYS.QUESTIONS);
      if (ARWEAVE_ACTIVE || canUseSessionStorage) {
        // Safety net: inject sessionName/sessionSlug if caller omitted it
        const _sessionName = String(cfg?.sessionName || cfg?.slug || '' || '');
        const _sessionSlug = resolveStorageSessionSlug(groupKeyOrCfg, cfg);
        const _sessionMetadataOptions = _sessionSlug ? { sessionSlug: _sessionSlug } : {};
        // With random question IDs a readable question carries its content hash; any other session's is unchanged.
        const qArrayToUpload = (Array.isArray(questionDataArray) ? questionDataArray : []).map((q) =>
          withQuestionContentHash(
            cfg,
            normalizeSessionNameFields!(
              {
                ...toMetadataPayload(q),
              },
              _sessionName,
              _sessionMetadataOptions,
            ) as Record<string, unknown>,
          ),
        );

        qArrayToUpload.forEach((questionData, index) => {
          validateNoLockedPlaintextInPayload(questionData, {
            family: 'question_metadata',
            path: `question metadata[${index}]`,
          });
        });

        const arweaveUploadOpts = await resolveArweaveUploadOpts(groupKeyOrCfg, {
          providerLike: ethersProvider,
          signer,
        });

        for (let questionData of qArrayToUpload) {
          const questionPayloadUpload = await uploadJsonPayloadForContractPointer({
            payload: questionData,
            resource: STORAGE_RESOURCE_KEYS.QUESTIONS,
            groupKeyOrCfg,
            cfg,
            arweaveUploadOpts,
            storageContext: {
              account,
              providerLike: ethersProvider,
            },
          });
          questionPayloadUploads.push(questionPayloadUpload);
        }
      } else {
        throw new Error(tr('Payload uploads are disabled; cannot add questions.'));
      }

      const questionArweaveHashBytesArray = questionPayloadUploads.map((upload) => upload.pointerBytes);
      questionArweaveHashBytesArray.forEach((hash, index) => {
        assertNonZeroBytes32(hash, `addQuestions: content hashes[${index}]`);
      });
      const SurveyContract = createSurveyContract(addr, signer);

      // i18n-ignore: log label
      rpcLog!('RPC Call (Tx):', {
        function: 'addQuestions',
        method: 'SurveyContract.addQuestions',
        params: {
          questionIdsCount: qIds32.length,
          questionArweaveHashBytesArrayCount: questionArweaveHashBytesArray.length,
          surveyIdsCount: sIds32.length,
        },
      });

      const txOverrides = await resolveTxGasOverrides!({
        contract: SurveyContract,
        method: 'addQuestions',
        args: [qIds32, questionArweaveHashBytesArray, sIds32],
        fallbackGasLimit: String(GAS_FALLBACKS!.addQuestions!(qIds32.length)),
        minEstimate: '80000',
        logLabel: 'addQuestions',
        preferFallbackGasLimit: true,
      });
      const { receipt } = await sendContractWriteViaProvider!({
        signingProvider: providerLocation,
        ethersProvider,
        signer,
        expectedFrom: account,
        contract: SurveyContract,
        expectedChainId: gAddrs.surveys?.chainId || cfg?.networkChainId,
        expectedEvent: 'QuestionsAdded',
        method: 'addQuestions',
        args: [qIds32, questionArweaveHashBytesArray, sIds32],
        txOverrides,
        rpcFunction: 'addQuestions',
        revertMessage: tr('{method} transaction reverted on-chain.', { method: 'addQuestions' }),
      });

      const uploadedQuestions = qIds32.map((id: string, index: number) => {
        const upload = questionPayloadUploads[index] || {};
        return attachStorageRefCompatibilityFields!(
          {
            questionId: id,
            arweaveTxId: upload.arweaveTxId || '',
            storageRef: upload.storageRef || null,
            resource: STORAGE_RESOURCE_KEYS.QUESTIONS,
          },
          { resource: STORAGE_RESOURCE_KEYS.QUESTIONS },
        );
      });

      clearReadCachesForGroup!(groupKeyOrCfg);
      return { receipt, uploadedQuestions };
    },

    submitResponses: async function (
      providerName: ProviderName,
      questionIds: Bytes32Input[],
      questionResponses: MetadataPayload[],
      surveyId: Bytes32Input,
      surveyResponse: MetadataPayload | null | undefined,
      groupKeyOrCfg: GroupKeyOrConfig = null,
      options: {
        operationId?: string;
        uploadRevisions?: Map<string, { revision: number; payloadDigest: string; settled: boolean }>;
        // Answers stored so far, of all this Submit uploads.
        onProgress?: (saved: number, total: number) => void;
      } = {},
    ) {
      let cfg = resolveSession!(groupKeyOrCfg || '');
      let sessionProjection = resolveSessionCapabilityProjection(cfg);
      if (sessionProjection.source === 'invalid_profile' || sessionProjection.source === 'missing') {
        throw new Error('submitResponses: session mode profile is missing, invalid, or unsupported.');
      }
      if (providerName === 'none') {
        throw new Error('submitResponses: read-only provider is not allowed here. Connect a wallet first.');
      }
      // Resolve the interactive signing provider based on the caller's intent.
      // Keep all ethers logic here, as requested.
      let signingProvider = this.getProviderLocation(providerName);

      // Keep Web3Auth override for easy re-enable; it is no-op without a provider.
      if (providerName === 'web3auth') {
        if (window.web3authProvider) {
          signingProvider = window.web3authProvider;
        } else {
          throw new Error(tr('Selected wallet provider is not available. Log in or reconnect your wallet first.'));
        }
      }

      // 🔐 Normalize identifiers to bytes32 at the boundary
      const ensureHash = (v: Bytes32Input) => {
        try {
          if (cryptoUtils && typeof cryptoUtils.hashIdentifier === 'function') {
            return cryptoUtils.hashIdentifier(v);
          }
        } catch {}
        try {
          if (utils.isHexString(v, 32)) return String(v).toLowerCase();
        } catch {}
        const s = v === null || v === undefined ? '' : String(v);
        return s.trim() === '' ? ethers.constants.HashZero : utils.id(s);
      };

      const hashedQuestionIds = Array.isArray(questionIds) ? questionIds.map(ensureHash) : [];
      const hashedSurveyId = ensureHash(surveyId);
      const hasSurveyId = hasNonZeroHashValue(hashedSurveyId);
      const hasSurveyResponse = !!surveyResponse;
      if (hasSurveyId !== hasSurveyResponse) {
        throw new Error('submitResponses: survey response ID/hash mismatch.');
      }

      // Each pointer is assigned by array position. Check the pairing before
      // paying for uploads or saving any Worker answer under the wrong ID.
      if (!Array.isArray(questionResponses) || questionResponses.length !== hashedQuestionIds.length) {
        throw new Error('submitResponses: question IDs and answers must match in length.');
      }
      hashedQuestionIds.forEach((id: string, i: number) => {
        assertNonZeroBytes32(id, `submitResponses: questionIds[${i}]`);
        const rowId = questionResponses[i]?.questionID ?? questionResponses[i]?.questionId;
        if (rowId != null && ensureHash(String(rowId)).toLowerCase() !== String(id).toLowerCase()) {
          throw new Error(`submitResponses: questionIds[${i}] does not match the answer.`);
        }
      });
      if (!utils.isHexString(hashedSurveyId, 32)) {
        throw new Error('submitResponses: surveyId is not a bytes32.');
      }

      // Build ethers provider/signer from the chosen interactive provider.
      const ethersProvider = new ethers.providers.Web3Provider(signingProvider);
      const signer = ethersProvider.getSigner();
      const userAddress = await signer.getAddress(); // throws if no account

      // Prepare data to upload and on-chain params.
      let questionResponseUploads: PayloadPointerUpload[] = [];
      let surveyResponseUpload: PayloadPointerUpload | null = null;
      let surveyResponseHashBytes = ethers.constants.HashZero;

      const resolvedArweaveOpts = await resolveArweaveUploadOpts(groupKeyOrCfg, {
        providerLike: ethersProvider,
        signer,
        refreshSessionConfig:
          typeof refreshSessionRegistryFieldsCache === 'function' &&
          (sessionProjection.isRegistryCanonical || sessionProjection.source === 'legacy_registry')
            ? async ({
                slug,
                sessionConfig,
              }: {
                slug: string;
                sessionConfig: {
                  sessionId?: unknown;
                  __registry?: { sessionIdHex?: unknown };
                  [key: string]: unknown;
                } | null;
              }) =>
                refreshSessionRegistryFieldsCache({
                  chainId:
                    resolveSessionCapabilityProjection(sessionConfig).chainId || sessionProjection.chainId || null,
                  slug,
                  sessionId:
                    sessionConfig?.sessionId || sessionConfig?.__registry?.sessionIdHex || cfg?.sessionId || null,
                  providerLike: signingProvider,
                })
            : null,
      });
      if (resolvedArweaveOpts?.sessionConfig) {
        cfg = resolvedArweaveOpts.sessionConfig;
        sessionProjection = resolveSessionCapabilityProjection(cfg);
        if (sessionProjection.source === 'invalid_profile' || sessionProjection.source === 'missing') {
          throw new Error('submitResponses: refreshed session mode profile is missing, invalid, or unsupported.');
        }
      }
      const workerResponseIdentity =
        sessionProjection.profileValid && sessionProjection.isWorkerCanonical
          ? {
              sessionId: resolveWorkerCanonicalSessionIdHex(cfg),
              sessionSlug: normalizeSessionSlug(resolveStorageSessionSlug(groupKeyOrCfg, cfg)),
            }
          : null;
      const operationId = options.operationId || utils.hexlify(utils.randomBytes(16));
      const uploadRevisions =
        options.uploadRevisions || new Map<string, { revision: number; payloadDigest: string; settled: boolean }>();
      const responseRequestId = (id: string, payload: MetadataPayload, reuseSettled = false) => {
        if (!workerResponseIdentity) return undefined;
        const payloadDigest = utils.sha256(utils.toUtf8Bytes(JSON.stringify(payload)));
        const previous = uploadRevisions.get(id);
        // An unchanged survey container stays the same across answer retries.
        // Individual saved answers still need new revisions when resubmitted,
        // including returning to a prior value within the same operation.
        const revision = previous
          ? previous.revision +
            ((previous.settled && !reuseSettled) || previous.payloadDigest !== payloadDigest ? 1 : 0)
          : 0;
        uploadRevisions.set(id, { revision, payloadDigest, settled: false });
        return `answer:v1:${operationId}:${id}:${revision}`;
      };
      if (workerResponseIdentity && (!workerResponseIdentity.sessionId || !workerResponseIdentity.sessionSlug)) {
        throw new Error('submitResponses: exact Worker session identity is required.');
      }
      const canUseSessionStorage = isCloudflareStorageResource(cfg, STORAGE_RESOURCE_KEYS.RESPONSES!);
      const workerCanonicalStorage =
        sessionProjection.profileValid && sessionProjection.isWorkerCanonical && canUseSessionStorage;
      // On-chain sessions save the whole survey as one copy, so an edit is merged
      // into the stored copy. Worker sessions keep each answer as its own row.
      const submittedSurveyResponse = surveyResponse as MetadataPayload;
      const mergesStoredCopy = !workerCanonicalStorage && !!surveyResponse;
      const readSurveyPointer = () =>
        this.getResponseHash('none', userAddress, hashedSurveyId, cfg, { throwOnError: true, blockTag: 'latest' });
      let mergedFromPointer: unknown = null;
      const mergeStoredCopy = async (): Promise<void> => {
        try {
          // The pointer first: a save landing between these reads is then seen as a change.
          const pointer = await readSurveyPointer();
          const raw = { throwOnError: true, rawPayload: true, forceArweaveFetch: true, blockTag: 'latest' } as const;
          const stored = await this.getSurveyResponse('none', userAddress, hashedSurveyId, cfg, raw);
          const snapshot = await recoverTerminalSnapshot(stored, questionResponses, {
            readSurvey: () =>
              this.getSurveyDataById('none', hashedSurveyId, cfg, { throwOnFailure: true, skipDecrypt: true }),
            readAnswer: (id) => this.getResponse('none', userAddress, id, cfg, raw),
          });
          surveyResponse = mergeSurveyResponseSnapshot(snapshot, submittedSurveyResponse, questionResponses);
          mergedFromPointer = pointer;
        } catch (cause: unknown) {
          throw Object.assign(
            new Error(tr('Unable to read the complete stored survey response. Please retry submission.')),
            {
              cause,
              retryable: true,
            },
          );
        }
      };
      if (mergesStoredCopy) await mergeStoredCopy();
      // Uploads sit at their answer's index; a partial Submit leaves gaps, and only stored answers are named.
      const workerSubmissionReceipt = (uploads: Array<PayloadPointerUpload | undefined>) => {
        const stored = uploads.flatMap((upload, index) =>
          upload ? [{ questionId: hashedQuestionIds[index], storageRef: upload.storageRef }] : [],
        );
        return {
          workerCanonicalSubmission: true,
          questionResponseRefs: stored,
          sessionSlug: workerResponseIdentity?.sessionSlug || resolveStorageSessionSlug(groupKeyOrCfg, cfg),
          storageRefs: [surveyResponseUpload?.storageRef, ...stored.map((ref) => ref.storageRef)].filter(Boolean),
        };
      };
      let uploadSurveyResponse = async (): Promise<void> => {};
      if (ARWEAVE_ACTIVE || canUseSessionStorage) {
        const uploadContext = {
          account: userAddress,
          providerLike: ethersProvider,
          signer,
          chainId: sessionProjection.chainId,
        };
        const arweaveOpts = {
          ...resolvedArweaveOpts,
          context: uploadContext,
        };
        if (canUseSessionStorage) {
          // The answers exactly as the Worker will store them: a refusal names the
          // question here, before anything uploads, instead of failing with a 413.
          const uploadProblem = readStoredAnswersUploadProblem(
            questionResponses.map((response) =>
              workerResponseIdentity ? { ...response, ...workerResponseIdentity } : response,
            ),
            surveyResponse && workerResponseIdentity
              ? { ...surveyResponse, ...workerResponseIdentity }
              : surveyResponse,
          );
          if (uploadProblem) throw new Error(uploadProblem);
        }
        uploadSurveyResponse = async () => {
          const surveyResponsePayload = (
            workerResponseIdentity ? { ...surveyResponse, ...workerResponseIdentity } : surveyResponse
          ) as MetadataPayload;
          validateNoLockedPlaintextInPayload(surveyResponsePayload, {
            family: 'survey_response_payload',
            path: 'survey response',
          });
          surveyResponseUpload = await uploadJsonPayloadForContractPointer({
            payload: surveyResponsePayload,
            requestId: responseRequestId(hashedSurveyId, surveyResponsePayload, true),
            resource: STORAGE_RESOURCE_KEYS.RESPONSES!,
            groupKeyOrCfg,
            cfg,
            arweaveUploadOpts: arweaveOpts,
            uploadWithRetry: true,
            storageContext: uploadContext,
          });
          const surveyRevision = uploadRevisions.get(hashedSurveyId);
          if (surveyRevision) surveyRevision.settled = true;
          surveyResponseHashBytes = surveyResponseUpload?.pointerBytes || ethers.constants.HashZero;
        };
        if (surveyResponse) await uploadSurveyResponse();
        const uploadAnswer = async (index: number) => {
          const response = questionResponses[index];
          const responsePayload = workerResponseIdentity ? { ...response, ...workerResponseIdentity } : response;
          validateNoLockedPlaintextInPayload(responsePayload, {
            family: 'question_response_payload',
            path: 'question response',
          });
          const responseUpload = await uploadJsonPayloadForContractPointer({
            payload: responsePayload,
            requestId: responseRequestId(hashedQuestionIds[index], responsePayload),
            resource: STORAGE_RESOURCE_KEYS.RESPONSES!,
            groupKeyOrCfg,
            cfg,
            arweaveUploadOpts: arweaveOpts,
            uploadWithRetry: true,
            storageContext: uploadContext,
          });
          const questionRevision = uploadRevisions.get(hashedQuestionIds[index]);
          if (questionRevision) questionRevision.settled = true;
          return responseUpload;
        };
        // Arweave uploads go one at a time, to avoid anchor/signature races for one wallet. A Worker
        // stores each answer on its own, so a few go at once; answers to one question share a lane,
        // so a later version never lands before an earlier one.
        const lanes = new Map<string, number[]>();
        questionResponses.forEach((_response, index) => {
          const key = String(hashedQuestionIds[index]).toLowerCase();
          const lane = lanes.get(key);
          if (lane) lane.push(index);
          else lanes.set(key, [index]);
        });
        const queue = lanes.values();
        const uploads: Array<PayloadPointerUpload | undefined> = new Array(questionResponses.length);
        const progress: { stored: number; failure?: { error: unknown } } = { stored: 0 };
        const worker = async () => {
          for (const lane of queue) {
            for (const index of lane) {
              if (progress.failure) return;
              try {
                uploads[index] = await uploadAnswer(index);
              } catch (error: unknown) {
                progress.failure ||= { error };
                return;
              }
              progress.stored += 1;
              // A view closing cannot undo a completed upload. Keep the
              // receipt and wait for all in-flight writes before returning.
              try {
                options.onProgress?.(progress.stored, questionResponses.length);
              } catch (error) {
                contractsLog.warn?.('Unable to report answer upload progress.', error);
              }
            }
          }
        };
        const concurrency = workerCanonicalStorage ? WORKER_ANSWER_UPLOAD_CONCURRENCY : 1;
        // Every upload in flight settles before this Submit ends, so a retry never races one of them.
        await Promise.all(Array.from({ length: Math.min(concurrency, lanes.size) }, worker));
        if (progress.failure) {
          const { error } = progress.failure;
          // A Worker-stored answer is saved on its own. Name the answers stored before the
          // failure, so the caller retries only the rest.
          if (workerCanonicalStorage && progress.stored > 0) {
            throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), {
              cause: error,
              partialReceipt: workerSubmissionReceipt(uploads),
            });
          }
          throw error;
        }
        questionResponseUploads = uploads as PayloadPointerUpload[];
      } else {
        return; // no-op when no configured payload storage path is available
      }

      // A save from another tab or device since the merge would lose its edit to this
      // one, so build the copy again from what it saved. The contract can't check this,
      // so two saves within the last few seconds before sending can still collide.
      for (let attempt = 0; mergesStoredCopy; attempt += 1) {
        let latestPointer: unknown;
        try {
          latestPointer = await readSurveyPointer();
        } catch (cause: unknown) {
          throw Object.assign(new Error(tr('Unable to check the stored survey response. Please retry submission.')), {
            cause,
            retryable: true,
          });
        }
        if (latestPointer === mergedFromPointer) break;
        if (attempt >= SURVEY_COPY_RECHECK_LIMIT) {
          throw Object.assign(
            new Error(tr('Your answers to this survey are changing elsewhere. Please retry submission.')),
            {
              retryable: true,
            },
          );
        }
        await mergeStoredCopy();
        await uploadSurveyResponse();
      }

      const questionResponseHashesBytes = questionResponseUploads.map((upload) => upload.pointerBytes);
      // Regression guard: zero remains the absence sentinel on-chain, so uploaded
      // pointers and the optional survey pair must be validated before wallet submission.
      questionResponseHashesBytes.forEach((hash, index) => {
        assertNonZeroBytes32(hash, `submitResponses: questionResponseHashes[${index}]`);
      });
      if (hasSurveyResponse) {
        assertNonZeroBytes32(surveyResponseHashBytes, 'submitResponses: survey response hash');
      }

      if (workerCanonicalStorage) {
        const receipt = workerSubmissionReceipt(questionResponseUploads);
        if (!receipt.storageRefs.length) {
          throw new Error(tr('Worker-canonical response submission did not return durable storage references.'));
        }
        return receipt;
      }

      // === Address resolution (group-aware; no SURVEYS_ADDRESS fallback)
      const gAddrs = getSessionAddresses!(cfg);
      const addr = gAddrs.surveys?.address;
      if (!addr) {
        contractsLog.log!('[submitResponses] Missing surveys address in group config; aborting tx.');
        return; // early return (no throw)
      }

      const SurveyContract = createSurveyContract(addr, signer);
      const txArgs: unknown[] = [
        hashedQuestionIds,
        questionResponseHashesBytes,
        hashedSurveyId,
        surveyResponseHashBytes,
      ];
      const txOverrides = await resolveTxGasOverrides!({
        contract: SurveyContract,
        method: 'submitResponses',
        args: txArgs,
        fallbackGasLimit: String(GAS_FALLBACKS!.submitResponses!(hashedQuestionIds.length)),
        minEstimate: '80000',
        logLabel: 'submitResponses',
        preferFallbackGasLimit: true,
      });

      // i18n-ignore: log label
      rpcLog!('RPC Call (Tx):', {
        function: 'submitResponses',
        method: 'SurveyContract.submitResponses',
        params: {
          userAddress,
          questionIdsCount: hashedQuestionIds.length,
          gasLimit: txOverrides?.gasLimit?.toString?.() || null,
        },
      });

      try {
        const { receipt } = await sendContractWriteViaProvider!({
          signingProvider,
          ethersProvider,
          signer,
          // The uploaded answers name this responder.
          expectedFrom: userAddress,
          contract: SurveyContract,
          expectedChainId: gAddrs.surveys?.chainId || cfg?.networkChainId,
          expectedEvent: 'ResponsesSubmitted',
          method: 'submitResponses',
          args: txArgs,
          txOverrides,
          rpcFunction: 'submitResponses',
          revertMessage: tr('{method} transaction reverted on-chain.', { method: 'submitResponses' }),
        });
        clearReadCachesForGroup!(groupKeyOrCfg);
        return surveyResponse ? { ...receipt, __ceSurveyResponse: surveyResponse } : receipt;
      } catch (error: unknown) {
        notifyUserFacingTransactionError!(error);
        // i18n-ignore: log label
        contractsLog.error!('Error sending transaction with provider.request:', error);
        throw error;
      }
    },
  } satisfies WriteMethods;
};

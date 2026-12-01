import { audioFileExtension } from '../audio/audioFileExtension';
import { tr } from '../i18n/translate';
/**
 * @module aiClient
 * @description AI orchestration layer — unified entry point for AI API calls, streaming responses,
 *              survey analysis, audio transcription, and comparison toolkit dispatch.
 *
 * Key exports: callAI, analyzeClusterOpinions, rankQuestionsAI, requestAiRewrite, transcribeAudio, runCompareToolkit
 */
// Purpose: AI orchestration only — unified compare entry + toolkit calls.
// All math/heuristics live in utilities/survey/compareUsers.ts

import { aiRewritePrompt } from '../../prompts/aiRewritePrompt.js';
import buildClusterAnalysisPrompt, {
  CLUSTER_ANALYSIS_RESPONSE_FORMAT,
  CLUSTER_ANALYSIS_SYSTEM_PROMPT,
} from '../../prompts/clusterAnalysisPrompt.js';
import buildCompareToolkitPrompt from '../../prompts/compareToolkitPrompt.js';
import buildPhotoAnalysisPrompt from '../../prompts/photoAnalysisPrompt.js';
import { fillPromptTemplate } from '../../prompts/promptFormat.js';
import { RANK_QUESTIONS_RESPONSE_FORMAT, rankQuestionsPrompt } from '../../prompts/rankQuestionsPrompt.js';
import { getEffectiveAiConfig, getEffectiveTranscriptionConfig } from './aiSettings.js';
import {
  TRANSCRIBE_MAX_UPLOAD_BYTES,
  TRANSCRIBE_WAV_TARGET_HZ,
  mergeTranscriptText,
  normalizeAudioToWav,
  splitAudioBlobToWavChunks,
  transcriptionChunkSeconds,
} from './aiClientAudioTranscription.js';
import { getEffectiveArweaveKey } from '../session/resourceKeys.js';
import { getCorsProxyUrlOrThrow } from '../worker/corsProxy.js';
import { fetchWorkerWithAuth } from '../worker/workerAuth.js';
import { defaultStrictAllowDemoFallback } from '../worker/workerSessionResolution.js';
import { normalizeBaseUrl } from '../urlUtils.js';
import { buildE2eMockClusterAnalysis, buildE2eMockCompareBullets, isE2eAiMockEnabled } from './aiClientE2eMocks.js';
import {
  asParsedJsonRecord,
  buildHeuristicClusterSummary,
  deriveFallbackClusterName,
  parseJsonFlexible,
  readParsedLegacyString,
  stripEnclosingMarkdownFences as _stripEnclosingMarkdownFences,
} from './aiClientParsing.js';
import {
  getSupportedPhotoMimeType,
  readFileAsDataUrl,
  resolvePhotoAnalysisSupport,
  stripDataUrlPrefix,
} from './aiClientPhotoSupport.js';
import {
  buildAiConfigRequest,
  buildArweaveKeyRequest,
  buildTranscriptionConfigRequest,
  normalizeAiClientOptions,
  pickAiRequestOpts,
  readAiErrorMessage,
  readAiOptionTaskType,
  readAiOptionThinking,
  readAiOptionThrowOnError,
  readAiOptionWorkerUrl,
  readAiTaskType,
  readArweaveJwkOption,
  resolveAudioSummaryOptions,
  resolveAiSessionOptions,
  resolveAiSessionSelection,
  resolveTranscriptionUploadOptions,
  withAiTaskTypeFallback,
} from './aiClientRequestOptions.js';
import { readCompareToolkitTask, resolveCompareToolkitPayload } from './aiCompareContracts.js';
import {
  buildAiWorkerRequestPlan,
  parseAiWorkerCompletion,
  readAiWorkerFirstMessageContentLength,
  resolveAiWorkerEndpoint,
} from './aiClientWorkerTransport.js';
import {
  resolveTranscriptionWorkerEndpoint,
  uploadAudioForTranscription,
  uploadAudioForDiarizedTranscription,
  SpeakerLabelsUnavailableError,
  type DiarizedTranscription,
} from './aiClientTranscriptionWorkerTransport.js';
import type { KnownSpeaker } from '../audio/speakerTranscript';
import { enqueueAiCallWithRetry } from './aiClientQueue.js';
import { normalizeUserAnalysisBreakdown } from './userAnalysisBreakdown';

import { createLogger } from '../logging.js';
import type { UnknownRecord } from '../session/sessionTypes.js';

const aiLog = createLogger('ai');
type PhotoUploadFile = {
  name?: string;
  type?: string;
};
type AudioUploadBlob = Blob & {
  name?: string;
  size?: number;
  type?: string;
};
const asRecord = (value: unknown): UnknownRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : {};

export { TRANSCRIBE_MAX_UPLOAD_BYTES } from './aiClientAudioTranscription.js';
export { isE2eAiMockEnabled } from './aiClientE2eMocks.js';
export { fetchContentFromURL, processAdditionalSources } from './aiClientSourceFetch.js';

/* ======================================================================
 * Dev/E2E-only AI mock mode
 * ====================================================================== */

export const analyzePhotoForQuestionGeneration = async (file: PhotoUploadFile, opts: unknown = {}) => {
  if (!file) throw new Error(tr('Missing photo file.'));

  const mimeType = getSupportedPhotoMimeType(file);
  if (!mimeType) {
    throw new Error(tr('Unsupported photo format. Use png, jpg, jpeg, webp, or gif.'));
  }

  const ai = await getEffectiveAiConfig(buildAiConfigRequest(opts));
  const support = resolvePhotoAnalysisSupport(ai);
  if (!support.supported) {
    throw new Error(support.error || tr('Configured AI provider/model does not support photo analysis.'));
  }

  const dataUrl = await readFileAsDataUrl(file as Blob & { name?: unknown; type?: unknown });
  const prompt = buildPhotoAnalysisPrompt(file?.name || '');
  const messages = (() => {
    if (support.format === 'openai-responses') {
      return [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: prompt },
            { type: 'input_image', image_url: dataUrl },
          ],
        },
      ];
    }
    if (support.format === 'anthropic') {
      return [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: mimeType,
                data: stripDataUrlPrefix(dataUrl),
              },
            },
          ],
        },
      ];
    }
    return [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ];
  })();

  const text = await callAI('', {
    ...pickAiRequestOpts(opts),
    provider: ai.provider,
    messages,
    maxTokens: 1200,
    temperature: 0.2,
    taskType: 'summarize',
  });
  const trimmed = String(text || '').trim();
  if (!trimmed) {
    throw new Error(tr('Photo analysis returned no usable text.'));
  }
  return {
    text: trimmed,
    provider: ai.provider,
    model: ai.model,
    requestFormat: support.format,
  };
};

/* ======================================================================
 * Core fetch + AI helpers
 * ====================================================================== */

/**
 * Call AI via the Cloudflare Worker AI proxy using resolved settings.
 * The worker must support:
 *   POST { action:'ai', provider, model, temperature?, max_tokens?, messages:[{role, content}] }
 * And respond with: { completion: "<text>" }
 */
// The reply's body. A connection lost while it is read had already reached the Worker, which has passed the request
// on to the provider: the error keeps the browser's words, which say what the person sees, but is no longer the
// browser's own TypeError, so it is never taken for a request that did not arrive and sent again.
const readAiWorkerReply = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch (error) {
    throw error instanceof TypeError ? new Error(error.message) : error;
  }
};

const callAICompletion = async (prompt: unknown, opts: unknown = {}) => {
  try {
    const thinkingRequested = readAiOptionThinking(opts);
    const aiRequestOpts = normalizeAiClientOptions(opts);
    const { context, sessionConfig, sessionSlug } = resolveAiSessionOptions(opts);
    const ai = await getEffectiveAiConfig(buildAiConfigRequest(opts, { thinking: thinkingRequested }));
    const taskType = readAiTaskType(aiRequestOpts);

    const thinking = thinkingRequested && ai.provider === 'anthropic';

    const { endpointLabel, maxTokens, messages, requestBody, shouldUseAnonymousFirst, tokenBudgetKey } =
      buildAiWorkerRequestPlan({
        ai,
        prompt,
        opts: {
          ...aiRequestOpts,
          thinking,
        },
        taskType,
      });

    const corsWorkerUrl = await getCorsProxyUrlOrThrow({
      sessionSlug,
      sessionConfig,
      context,
      allowDemoFallback: defaultStrictAllowDemoFallback(),
    });
    const { endpoint, baseUrl } = resolveAiWorkerEndpoint(corsWorkerUrl);
    const sessionSelection = resolveAiSessionSelection(opts);
    aiLog.log('[aiClient] worker route selected', {
      sessionSlug: String(sessionSlug || ''),
      workerUrl: baseUrl,
      gateStatus: String(sessionSelection?.gateStatus || ''),
      reason: String(sessionSelection?.reason || ''),
    });
    aiLog.log('[aiClient] AI request params', {
      provider: ai.provider,
      model: ai.model,
      endpoint: endpointLabel,
      tokenBudgetKey,
      tokenBudgetValue: maxTokens,
      messageCount: messages.length,
      firstMessageLength: readAiWorkerFirstMessageContentLength(messages),
    });
    const gateStatus = String(sessionSelection?.gateStatus ?? '')
      .trim()
      .toLowerCase();
    // For open-gate sessions, skip auth fallback when gate data is unavailable.
    // Auth retries still depend on the same on-chain gate RPC resolution.
    const fallbackOnGateUnavailable = gateStatus !== 'no-gate';
    const response = await fetchWorkerWithAuth(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The Worker answers at once and keeps the connection busy until the reply is ready, so a long reply is not
        // cut as idle on the way. An older Worker ignores this and answers as before.
        body: JSON.stringify({ ...asRecord(requestBody), keepAlive: true }),
      },
      {
        sessionSlug,
        sessionConfig,
        context,
        workerUrl: baseUrl,
        preferAnonymous: shouldUseAnonymousFirst,
        anonymousOnly: aiRequestOpts.anonymousOnly === true,
        fallbackOnGateUnavailable,
        allowDemoFallback: defaultStrictAllowDemoFallback(),
      },
    );

    const data = await readAiWorkerReply(response);
    const failure = asRecord(data).error;
    // With the connection kept busy the status is sent before the outcome is known, so a failure comes in a 200.
    if (!response.ok || failure) {
      throw new Error(String(failure || tr('AI request failed')));
    }

    const reportedModel = asRecord(asRecord(data).raw).model ?? asRecord(data).model;
    const model = typeof reportedModel === 'string' ? reportedModel.trim() : '';
    return {
      text: parseAiWorkerCompletion(data),
      generation: {
        provider: ai.provider,
        model: model || ai.model,
        source: model ? ('reported' as const) : ('requested' as const),
      },
    };
  } catch (error) {
    aiLog.error('Error calling AI via Worker:', error);
    throw error;
  }
};

export const callAI = async (prompt: unknown, opts: unknown = {}): Promise<string> =>
  (await callAICompletion(prompt, opts)).text;

/**
 * In-process queue wrapper for AI calls (concurrency = 1) with small
 * exponential backoff + jitter to soften transient 429/overload errors.
 *
 * Attempts: up to 3 (initial + 2 retries).
 */
export const callAIQueued = (prompt: unknown, opts: unknown = {}): Promise<string> => {
  return enqueueAiCallWithRetry(() => callAI(prompt, opts));
};

/**
 * rankQuestionsAI
 * Given a user query string, a list of question objects, and an integer topX,
 * calls the AI to produce a JSON object with a "selectedQuestionIDs" array in
 * descending order of relevance.
 */
export async function rankQuestionsAI(
  userQuery: unknown,
  questionList: unknown,
  topX = 10,
  opts: unknown = {},
): Promise<string[]> {
  const throwOnError = readAiOptionThrowOnError(opts);
  try {
    const candidates = (Array.isArray(questionList) ? questionList : [])
      .map((q: unknown) => {
        const question = asRecord(q);
        return {
          id: String(question.id || '').trim(),
          prompt: String(question.prompt || ''),
        };
      })
      .filter((q) => q.id.trim());
    const questionListJson = JSON.stringify(candidates, null, 2);

    const finalPrompt = fillPromptTemplate(rankQuestionsPrompt, {
      '{{userQueryJson}}': JSON.stringify(String(userQuery || '')),
      '{{questionListJson}}': questionListJson,
      '{{topX}}': String(topX),
    });

    const rawOutput = await callAI(finalPrompt.trim(), {
      ...pickAiRequestOpts(opts),
      response_format: RANK_QUESTIONS_RESPONSE_FORMAT,
      taskType: readAiOptionTaskType(opts, 'rank'),
    });

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawOutput.trim());
    } catch (_err) {
      const match = rawOutput.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          parsed = JSON.parse(match[0]);
        } catch (_fallbackErr) {
          parsed = null;
        }
      }
    }

    const selectedQuestionIDs = asRecord(parsed).selectedQuestionIDs;
    if (!parsed || !Array.isArray(selectedQuestionIDs)) {
      if (throwOnError) {
        // i18n-ignore: developer error naming the reply's JSON field
        throw new Error('AI ranking response missing selectedQuestionIDs array');
      }
      return [];
    }

    const allowedIds = new Set(candidates.map((q) => q.id));
    const seenIds = new Set();
    const ids = selectedQuestionIDs
      .filter((id: unknown) => typeof id === 'string' && id.trim() !== '')
      .map((id: string) => id.trim())
      .filter((id: string) => {
        if (!allowedIds.has(id) || seenIds.has(id)) return false;
        seenIds.add(id);
        return true;
      });

    return ids.length > topX ? ids.slice(0, topX) : ids;
  } catch (error) {
    aiLog.error('Error in rankQuestionsAI:', error);
    if (throwOnError) throw error;
    return [];
  }
}

/**
 * Minimal rewriting of user text to remove filler words and add punctuation.
 * Uses the imported aiRewritePrompt and callAI to do minimal edits.
 */
export async function requestAiRewrite(originalText: unknown, opts: unknown = {}): Promise<unknown> {
  try {
    const finalPrompt = fillPromptTemplate(aiRewritePrompt, { '<USER_TEXT>': String(originalText) });
    const cleaned = await callAI(finalPrompt, {
      ...(opts && typeof opts === 'object' ? opts : {}),
      taskType: readAiOptionTaskType(opts, 'rewrite'),
    });
    return cleaned.trim();
  } catch (error) {
    aiLog.error('requestAiRewrite error:', error);
    return originalText;
  }
}

// Cutting audio by length decodes it on the device. Audio within the upload limit that
// fails to decode, or takes longer than this, goes whole, so decoding never holds an upload.
const LENGTH_SPLIT_WAIT_MS = 30_000;

const splitWithinWait = async <T>(split: () => Promise<T[]>): Promise<T[]> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      split(),
      new Promise<T[]>((resolve) => {
        timer = setTimeout(() => {
          aiLog.warn('Audio decode is slow; uploading it whole.');
          resolve([]);
        }, LENGTH_SPLIT_WAIT_MS);
      }),
    ]);
  } catch (error) {
    aiLog.warn('Audio decode failed; uploading it whole:', error);
    return [];
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Audio transcription via Worker -> OpenAI Whisper.
 * Worker must expose POST /transcribe and return { text: "<transcript>" }.
 * Accepts a File or Blob. Preserves original filename/type when possible.
 * If the file uses an odd/unknown container, we try a minimal client-side
 * normalization to mono WAV (~16 kHz) using Web Audio.
 * Files above the upstream 25 MB limit are chunked client-side before upload, as is
 * audio longer than five minutes for models after whisper-1.
 *
 * Return contract unchanged: resolves to string (may be empty) or throws on error.
 */
export async function transcribeAudio(audioBlobOrFile: AudioUploadBlob, opts: unknown = {}): Promise<string> {
  if (!audioBlobOrFile) throw new Error(tr('No audio provided'));
  const { maxUploadBytes, signal } = resolveTranscriptionUploadOptions(opts, {
    defaultMaxUploadBytes: TRANSCRIBE_MAX_UPLOAD_BYTES,
  });
  const { prompt } = (opts || {}) as { prompt?: boolean };

  // Helper: coerce to a File when available to preserve filename
  const toFileLike = (blob: Blob & { name?: string }, nameFallback?: string): File | (Blob & { name?: string }) => {
    try {
      return new File([blob], nameFallback || `audio.${audioFileExtension(blob.type)}`, {
        type: blob.type || 'audio/wav',
      });
    } catch (error) {
      aiLog.warn('Audio File construction failed; falling back to Blob:', error);
      // Older browsers: attach name on Blob for worker-side filename hints
      blob.name = nameFallback || `audio.${audioFileExtension(blob.type)}`;
      return blob;
    }
  };

  const originalName = String(audioBlobOrFile.name || 'audio').trim();
  const lowerName = originalName.toLowerCase();
  const ext = lowerName.includes('.') ? lowerName.split('.').pop() || '' : '';
  const mime = String(audioBlobOrFile.type || '').toLowerCase();

  // Phone-format coverage
  const allowedExt = new Set(['m4a', 'mp3', 'aac', 'wav', 'webm', 'mp4', '3gp', 'ogg', 'opus']);
  const looksSupported = allowedExt.has(ext) || /^audio\/|^video\//i.test(mime);

  const isTooBig = typeof audioBlobOrFile.size === 'number' && audioBlobOrFile.size > maxUploadBytes;
  const needsNormalization = !looksSupported;

  let uploadFile: AudioUploadBlob = audioBlobOrFile;

  if (needsNormalization) {
    try {
      const normalized = await normalizeAudioToWav(audioBlobOrFile, TRANSCRIBE_WAV_TARGET_HZ);
      if (normalized) uploadFile = normalized;
    } catch (error) {
      aiLog.warn('Audio normalization failed; using original upload:', error);
      // Soft-fail: keep original; server may still accept it.
    }
  }

  const transport = await resolveTranscriptionTransport(opts);
  const maxSeconds = transcriptionChunkSeconds(transport.transcriptionCfg?.model);
  const exceedsUploadLimit = (uploadFile?.size || 0) > maxUploadBytes || isTooBig;
  const split = () =>
    splitAudioBlobToWavChunks(uploadFile, { maxUploadBytes, maxSeconds, targetHz: TRANSCRIBE_WAV_TARGET_HZ });

  // Regression guard: OpenAI's /transcribe endpoint accepts at most 25 MB per file.
  // Oversize uploads must be chunked client-side or they fail after multipart wrapping.
  // Models after whisper-1 also stop short on long audio, so theirs is cut by length.
  const chunkedUploads = exceedsUploadLimit ? await split() : maxSeconds ? await splitWithinWait(split) : [];
  // A request cancelled while its settings or audio were prepared starts no upload.
  signal?.throwIfAborted();
  if (exceedsUploadLimit && !chunkedUploads.length) {
    throw Object.assign(
      new Error(tr('Audio exceeds the /transcribe 25 MB upload limit and could not be decoded into smaller chunks.')),
      { status: 422 },
    );
  }
  // Audio that fits in one piece goes as recorded.
  if (exceedsUploadLimit || chunkedUploads.length > 1) {
    let merged = '';
    for (const chunk of chunkedUploads) {
      const chunkText = await uploadAudioForTranscription(chunk, transport, {
        onJsonParseError: (error) => aiLog.warn('Transcription response JSON parse failed:', error),
        signal,
        prompt,
      });
      merged = mergeTranscriptText(merged, chunkText);
    }
    return merged.trim();
  }

  const fname = uploadFile.name || `audio.${audioFileExtension(uploadFile.type || '')}`;
  return uploadAudioForTranscription(
    uploadFile instanceof Blob ? toFileLike(uploadFile, fname) : uploadFile,
    transport,
    {
      fileName: fname,
      onJsonParseError: (error) => aiLog.warn('Transcription response JSON parse failed:', error),
      signal,
      prompt,
    },
  );
}

/** Structured group capture: samples of voices from earlier uploads (`knownSpeakers`) keep their labels. */
export async function transcribeGroupAudio(audio: AudioUploadBlob, opts: unknown = {}): Promise<DiarizedTranscription> {
  if (!audio) throw new Error(tr('No audio provided'));
  const { signal } = resolveTranscriptionUploadOptions(opts, { defaultMaxUploadBytes: TRANSCRIBE_MAX_UPLOAD_BYTES });
  const { knownSpeakers, prompt } = (opts || {}) as { knownSpeakers?: KnownSpeaker[]; prompt?: boolean };
  try {
    if (audio.size > TRANSCRIBE_MAX_UPLOAD_BYTES)
      throw new SpeakerLabelsUnavailableError(tr('Speaker labels are unavailable for this audio size.'), true);
    return await uploadAudioForDiarizedTranscription(audio, await resolveTranscriptionTransport(opts), {
      signal,
      knownSpeakers,
      prompt,
    });
  } catch (error) {
    if (!(error instanceof SpeakerLabelsUnavailableError)) throw error;
    // The plain path already normalizes and chunks oversized audio safely.
    const text = await transcribeAudio(audio, opts);
    return error.chunkOnly ? { text, segments: [] } : { text, segments: [], labelsUnavailableReason: error.message };
  }
}

const resolveTranscriptionTransport = async (opts: unknown = {}) => {
  const { context, sessionConfig, sessionSlug } = resolveAiSessionOptions(opts);
  const transcriptionCfg = await getEffectiveTranscriptionConfig(buildTranscriptionConfigRequest(opts));

  if (transcriptionCfg.provider === 'local') {
    throw new Error(tr('Local transcription is not configured in this build.'));
  }

  const explicitWorkerUrl = normalizeBaseUrl(readAiOptionWorkerUrl(opts) || '');
  const corsWorkerUrl =
    explicitWorkerUrl ||
    (await getCorsProxyUrlOrThrow({
      sessionSlug,
      sessionConfig,
      context,
      allowDemoFallback: defaultStrictAllowDemoFallback(),
    }));
  const { endpoint, baseUrl } = resolveTranscriptionWorkerEndpoint(corsWorkerUrl);

  return {
    endpoint,
    baseUrl,
    sessionSlug,
    sessionConfig,
    context,
    transcriptionCfg,
  };
};

/**
 * Analyze a single cluster's opinions using the new prompt with naming support.
 * Expects `clusterData` to include:
 *   - clusterIndex (number)
 *   - clusterSize (number)
 *   - totalClusters (number)
 *   - topStatements: Array<{ label, questionIndex, prompt, cluster: {agree,disagree,unsure,responded,agreeRate,disagreeRate,unsureRate}, overall: {...}, differenceScore }>
 *
 * Returns: { name: string, short: string, long: string }
 * Backward compatible with older prompts that only returned { short, long }.
 */
export async function analyzeClusterOpinions(
  clusterData: unknown,
  allClustersData: unknown = null,
  opts: unknown = {},
) {
  try {
    if (isE2eAiMockEnabled()) {
      return buildE2eMockClusterAnalysis(clusterData);
    }

    // Build the user-facing prompt and prepend a simple system instruction inline.
    // (Our Worker call sends a single 'user' message; this keeps behavior minimal-change.)
    const userPrompt = buildClusterAnalysisPrompt(clusterData, allClustersData);
    const finalPrompt = `${CLUSTER_ANALYSIS_SYSTEM_PROMPT}\n\n${userPrompt}`;

    let name = null;
    let short = '';
    let long = '';
    let raw = '';
    const aiCallOpts = {
      ...withAiTaskTypeFallback(opts, 'summarize'),
      response_format: CLUSTER_ANALYSIS_RESPONSE_FORMAT,
    };

    try {
      raw = await callAIQueued(finalPrompt, { ...aiCallOpts, thinking: true });
    } catch (err) {
      try {
        raw = await callAIQueued(finalPrompt, { ...aiCallOpts, thinking: false });
      } catch (fallbackErr) {
        const message = readAiErrorMessage(fallbackErr, readAiErrorMessage(err, tr('AI request failed')));
        throw new Error(message);
      }
    }

    const parsed = asParsedJsonRecord(parseJsonFlexible(raw));
    if (parsed) {
      short = readParsedLegacyString(parsed, 'short').trim() || '';
      long = readParsedLegacyString(parsed, 'long').trim() || '';
      name = readParsedLegacyString(parsed, 'name').trim() || null;
    } else {
      // Fallback for older/freeform responses
      long = String(raw || '').trim();
      short = (long.split('\n').shift() || '').slice(0, 200);
    }

    if (!short || !long) {
      const fallback = buildHeuristicClusterSummary(clusterData);
      short = short || fallback.short;
      long = long || fallback.long;
    }

    if (!name) {
      name = deriveFallbackClusterName(clusterData);
    }

    return { name, short, long };
  } catch (err) {
    aiLog.error('analyzeClusterOpinions error:', err);
    // The report must retain its error/retry state instead of caching a local
    // heuristic as a successful sponsored AI response.
    throw err;
  }
}

/**
 * Analyze a single user's visible profile data (SBTs + answers).
 * Robust JSON parsing with safe fallbacks.
 *
 * @param {object} userData - { address, username?, sbts: [{name,address}], questions: [{id,type,prompt,answer}], surveys: [{surveyId,title,answeredCount,sample?}] }
 * @returns {Promise<{name:string, summary:string, details:string, historicalAlignment?:{figure:string, reasoning:string}}>}
 */
export async function analyzeUserOpinions(userData: unknown, opts: unknown = {}) {
  try {
    const { buildUserAnalysisPrompt, USER_ANALYSIS_RESPONSE_FORMAT } =
      await import('@ce-shared/userAnalysisPrompts.mjs');
    const prompt = buildUserAnalysisPrompt(userData);
    const aiCallOpts = { ...withAiTaskTypeFallback(opts, 'summarize'), response_format: USER_ANALYSIS_RESPONSE_FORMAT };
    const { text: raw, generation } = await enqueueAiCallWithRetry(() =>
      callAICompletion(prompt, { ...aiCallOpts, thinking: true }),
    );

    const parsed = asParsedJsonRecord(parseJsonFlexible(raw)) || {};

    // The analysis is sent back to the AI for its card (buildUserAnalysisCardPrompt), so its fallbacks stay English.
    // i18n-ignore: sent to the AI with the analysis
    const name = readParsedLegacyString(parsed, 'name').trim() || 'Profile Summary';
    const summary =
      readParsedLegacyString(parsed, 'summary').trim() ||
      // i18n-ignore: sent to the AI with the analysis
      'Neutral overview of user affiliations and consistent answer themes.';
    const details =
      // i18n-ignore: sent to the AI with the analysis
      readParsedLegacyString(parsed, 'details').trim() || 'No additional details were derived from the provided data.';

    // Safely parse historicalAlignment
    const ha = asParsedJsonRecord(parsed.historicalAlignment) || {};
    const historicalAlignment = {
      figure: readParsedLegacyString(ha, 'figure').trim() || '',
      reasoning: readParsedLegacyString(ha, 'reasoning').trim() || '',
    };

    const breakdown = normalizeUserAnalysisBreakdown(parsed.breakdown, userData);
    return { name, summary, details, historicalAlignment, breakdown, generation };
  } catch (err) {
    // User-triggered analysis requests need the real Worker failure so the UI can
    // explain why analysis did not run instead of presenting a synthetic result.
    if (readAiOptionThrowOnError(opts) || /on-chain gate data unavailable/i.test(readAiErrorMessage(err, ''))) {
      throw err;
    }
    aiLog.error('analyzeUserOpinions error:', err);
    return {
      name: 'Profile Summary', // i18n-ignore: sent to the AI with the analysis
      summary: 'We could not generate an AI summary at the moment.', // i18n-ignore: sent to the AI with the analysis
      details: 'Please try again later.', // i18n-ignore: sent to the AI with the analysis
      historicalAlignment: { figure: '', reasoning: '' },
    };
  }
}

/**
 * Write the words of a personal analysis card: a second request, made once the analysis is on screen so the
 * analysis itself stays quick. Returns the model's reply as it came; the card is built from it, and checked
 * against the answers it may quote, where it is shown. Throws when the request fails.
 *
 * @param {object} userData - the same payload the analysis was given
 * @param {{name?, summary?, details?, figure?, reasoning?}} analysis - what the analysis said
 */
export async function analyzeUserCard(userData: unknown, analysis: unknown = {}, opts: unknown = {}) {
  const { buildUserAnalysisCardPrompt, USER_ANALYSIS_CARD_RESPONSE_FORMAT } =
    await import('@ce-shared/userAnalysisPrompts.mjs');
  const prompt = buildUserAnalysisCardPrompt(userData, asRecord(analysis));
  const aiCallOpts = {
    ...withAiTaskTypeFallback(opts, 'summarize'),
    response_format: USER_ANALYSIS_CARD_RESPONSE_FORMAT,
  };
  const { text: raw } = await enqueueAiCallWithRetry(() => callAICompletion(prompt, aiCallOpts));
  const card = asParsedJsonRecord(parseJsonFlexible(raw));
  if (!card) throw new Error(tr('The AI reply was not a card.'));
  return card;
}

export type AnalysisCardPictureReply = { dataUrl: string; accentHex: string };
const analysisCardPictures = new Map<string, AnalysisCardPictureReply>();
// Answers that will not change during a visit: the figure cannot be drawn, or the session has no key to draw with.
const ANALYSIS_CARD_PICTURE_REFUSALS = new Set([
  'figure_not_recognised',
  'picture_refused',
  'picture_needs_openai_key',
]);
const analysisCardPictureRefusals = new Map<string, string>();

/**
 * Fetch the illustration for a personal analysis card: the matched historical figure, drawn in a style of
 * their own time. The Session Worker makes it with the session's key and keeps one per figure; only the
 * figure's name is sent, never an answer. Throws when the session cannot make one.
 */
export async function fetchAnalysisCardPicture(figure: string, opts: unknown = {}): Promise<AnalysisCardPictureReply> {
  const { context, sessionConfig, sessionSlug } = resolveAiSessionOptions(opts);
  const key = `${String(sessionSlug || '')}\n${figure}`;
  const known = analysisCardPictures.get(key);
  if (known) return known;
  const refusal = analysisCardPictureRefusals.get(key);
  if (refusal) throw new Error(refusal);
  const allowDemoFallback = defaultStrictAllowDemoFallback();
  const corsWorkerUrl = await getCorsProxyUrlOrThrow({ sessionSlug, sessionConfig, context, allowDemoFallback });
  const { baseUrl } = resolveAiWorkerEndpoint(corsWorkerUrl);
  const response = await fetchWorkerWithAuth(
    `${baseUrl}/analysis-card/picture`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ figure }) },
    // Asked for by the page, not the person: a lapsed sign-in leaves the card without a picture, it never
    // raises a sign-in prompt.
    { sessionSlug, sessionConfig, context, workerUrl: baseUrl, allowDemoFallback, prompt: false },
  );
  const data = asRecord(await response.json().catch(() => ({})));
  const image = asRecord(data.image);
  const mime = /^image\/(?:jpeg|png|webp)$/.test(String(image.mime)) ? String(image.mime) : '';
  if (!response.ok || !mime || typeof image.base64 !== 'string' || !image.base64) {
    const reason = typeof data.error === 'string' && data.error ? data.error : 'picture_unavailable';
    if (ANALYSIS_CARD_PICTURE_REFUSALS.has(reason)) analysisCardPictureRefusals.set(key, reason);
    throw new Error(reason);
  }
  const picture = {
    dataUrl: `data:${mime};base64,${image.base64}`,
    accentHex: String(asRecord(data.look).accentHex || ''),
  };
  // A few pictures are kept for the visit, so reopening an analysis does not fetch its picture again.
  if (analysisCardPictures.size >= 12) analysisCardPictures.delete(analysisCardPictures.keys().next().value as string);
  analysisCardPictures.set(key, picture);
  return picture;
}

/* ======================================================================
 * Compare Toolkit — AI calls only (no math here)
 * ====================================================================== */

/**
 * Unified entry for LLM-powered comparison subtasks.
 * This function is **AI-only** and returns raw model outputs (parsed),
 * leaving deterministic fallbacks to higher-level orchestrators.
 *
 * @param {"compare"|"axes"} task
 * @param {{users:Array}} payload
 * @param {{throwOnError?:boolean}} opts - `throwOnError` rethrows a failed call instead of returning null.
 * @returns {Promise<unknown>} Parsed JSON per task.
 */
export async function runCompareToolkit(task: unknown, payload: unknown = {}, opts: unknown = {}) {
  const t = readCompareToolkitTask(task);
  const comparePayload = resolveCompareToolkitPayload(payload);
  const safeUsers = comparePayload.users;
  const aiCallOpts = {
    ...pickAiRequestOpts(payload),
    ...pickAiRequestOpts(opts),
  };

  if (isE2eAiMockEnabled()) {
    const generation = { model: 'Preview', provider: 'mock', source: 'mock' };
    if (t === 'compare')
      return {
        ...buildE2eMockCompareBullets(),
        generation,
      };
    if (t === 'axes')
      return {
        axes: [
          {
            id: 'x',
            label: 'AI role', // i18n-ignore: mock AI output
            negativeLabel: 'Assist people', // i18n-ignore: mock AI output
            positiveLabel: 'Delegate decisions', // i18n-ignore: mock AI output
            description: 'Illustrative preview axis, not an analysis of these participants.', // i18n-ignore: mock AI output
          },
          {
            id: 'y',
            label: 'Participation', // i18n-ignore: mock AI output
            negativeLabel: 'Privacy first', // i18n-ignore: mock AI output
            positiveLabel: 'Transparency first', // i18n-ignore: mock AI output
            description: 'Illustrative preview axis, not an analysis of these participants.', // i18n-ignore: mock AI output
          },
        ],
        points: safeUsers.map((user, index) => ({
          address: asRecord(user).address,
          x: -0.6 + index * 0.04,
          y: index % 2 ? 0.5 : -0.5,
        })),
        generation,
      };
    return null;
  }

  const envelope = {
    task: t === 'compare' || t === 'axes' ? t : 'compare',
    users: safeUsers,
  };

  try {
    const prompt = buildCompareToolkitPrompt(envelope);
    const { text: raw, generation } = await enqueueAiCallWithRetry(() =>
      callAICompletion(prompt, { ...withAiTaskTypeFallback(aiCallOpts, 'compare'), thinking: true }),
    );
    const parsed = asParsedJsonRecord(parseJsonFlexible(raw));
    // Provenance comes from transport metadata, never from generated JSON.
    return parsed ? { ...parsed, generation } : null;
  } catch (err) {
    aiLog.error('runCompareToolkit error:', err);
    // The comparison page falls back to a local summary and says why.
    if (readAiOptionThrowOnError(opts)) throw err;
    return null;
  }
}

// AI Summarization of Audio

/* ======================================================================
 * NEW (appended): Audio discussion summary generator + Arweave uploader
 * ====================================================================== */

/**
 * generateAudioDiscussionSummary(transcript, opts?)
 * - Uses the reading-group Markdown prompt to summarize a multi-speaker discussion.
 * - Reuses callAIQueued for backoff/queue behavior.
 * - Returns plain Markdown (no fences).
 *
 * @param {string} transcript
 * @param {{style?: string, sessionTitle?: string}} opts
 * @returns {Promise<string>} Markdown
 */
export async function generateAudioDiscussionSummary(transcript: unknown, opts: unknown = {}): Promise<string> {
  const t = String(transcript || '').trim();
  if (!t || t.length < 20) {
    throw new Error(tr('Transcript is empty or too short (need ≥ 20 characters).'));
  }

  const { aiCallOptions: aiCallOpts, sessionTitle, style } = resolveAudioSummaryOptions(opts);

  try {
    const { audioSummaryPrompt } = await import('../../prompts/audioSummaryPrompt.js');

    const prompt = fillPromptTemplate(String(audioSummaryPrompt || ''), {
      '<TITLE>':
        // i18n-ignore: prompt text sent to the AI
        sessionTitle.replace(/\s+/g, ' ') || 'Reading Group Summary — [a short title you derive from the discussion]',
      '<STYLE>': style,
      '<TRANSCRIPT>': t,
    });

    const raw = await callAIQueued(prompt, { ...withAiTaskTypeFallback(aiCallOpts, 'summarize'), thinking: true });
    const md = _stripEnclosingMarkdownFences(String(raw || ''));
    if (!md) throw new Error(tr('AI returned an empty summary.'));
    return md;
  } catch (err) {
    const msg = readAiErrorMessage(err, tr('Failed to generate audio discussion summary.'));
    throw new Error(msg);
  }
}

/**
 * uploadMarkdownSummaryToArweave(markdown)
 * - Uploads the given Markdown to Arweave via arweaveClient.
 * - Returns { txId, url }.
 * - Throws on empty input or upload failures with a clear message.
 *
 * Note: Tries "md" format first as requested. If the helper does not support
 *       "md", falls back to "json" to avoid breaking the flow.
 */
export async function uploadMarkdownSummaryToArweave(markdown: unknown, opts: unknown = {}) {
  const md = String(markdown || '').trim();
  if (!md) throw new Error(tr('Cannot upload empty Markdown summary.'));

  try {
    const { arweaveClient } = await import('../arweave/arweaveClient.js');
    const { context, preferLocal, sessionConfig, sessionSlug } = buildArweaveKeyRequest(opts);
    const { arweaveJwk, hasArweaveJwk } = readArweaveJwkOption(opts);
    const arweaveKey = hasArweaveJwk
      ? { arweaveJwk }
      : {
          arweaveJwk:
            (
              await getEffectiveArweaveKey({
                sessionSlug,
                sessionConfig,
                preferLocal,
                context,
              })
            )?.arweaveJwk || '',
        };
    const uploadOpts = {
      ...arweaveKey,
      sessionSlug,
      sessionConfig,
      context,
    };

    let txId;
    try {
      // Preferred path per spec
      txId = await arweaveClient.uploadDataToArweave(md, 'md', uploadOpts);
    } catch (e) {
      // Graceful fallback for environments where 'md' is not supported by the uploader
      if (/Unsupported format:\s*md/i.test(readAiErrorMessage(e, ''))) {
        txId = await arweaveClient.uploadDataToArweave(md, 'json', uploadOpts);
      } else {
        throw e;
      }
    }

    if (!txId || typeof txId !== 'string') {
      throw new Error(tr('Upload failed: missing transaction ID.'));
    }

    const url = arweaveClient.buildArweaveGatewayUrl(txId);
    const mdUrl = `[${url}](${url})`;
    return { txId, url, mdUrl };
  } catch (err) {
    const msg = readAiErrorMessage(err, tr('Failed to upload summary to Arweave.'));
    throw new Error(msg);
  }
}

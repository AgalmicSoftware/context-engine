/**
 * @file useWhisper.js
 * @module useWhisper
 * @description React hook for audio recording and Whisper transcription — manages microphone access,
 *              voice activity detection, and transcription of the finished recording via the worker.
 *
 * Key exports: useWhisper, RECORDING_STATUS
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { transcribeAudio } from './ai/aiClient.js';
import type { getEffectiveTranscriptionConfig } from './ai/aiSettings.js';
import { createLogger } from './logging.js';
import { requestPreferredSpeechMicrophone } from './audio/microphoneSelection.js';
import { mergeTranscript } from './audio/mergeTranscript.js';
import { tr } from './i18n/translate';

type TranscriptionOptions = NonNullable<Parameters<typeof getEffectiveTranscriptionConfig>[0]>;
type RecordRtcConstructor = typeof import('recordrtc');
type HarkFactory = typeof import('hark');
type RecordRtcModule = RecordRtcConstructor | { default: RecordRtcConstructor };
type HarkModule = HarkFactory | { default: HarkFactory };
const hasWhisperFields = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && value !== undefined;
const readWhisperField = (value: unknown, key: string): unknown => (hasWhisperFields(value) ? value[key] : undefined);
type UseWhisperOptions = {
  apiKey?: string;
  model?: string;
  sessionSlug?: TranscriptionOptions['sessionSlug'];
  sessionConfig?: TranscriptionOptions['sessionConfig'];
  context?: TranscriptionOptions['context'];
  workerUrl?: string;
  silenceDetection?: boolean;
  onTranscriptionComplete?: (transcript: string) => void;
  onError?: (error: unknown) => void;
  onRecordingStop?: (blob: Blob | null, mimeType: string) => void;
  silenceThresholdDb?: number;
  silenceDurationMs?: number;
  /**
   * False never asks for a signature or passkey: a request that needs one fails instead, and the person's own
   * key, which may need a signature to read, isn't used.
   */
  signInPrompt?: boolean;
};

const whisperLog = createLogger('whisper');

// Heavy audio deps are dynamically imported so they don't inflate initial bundle size.
// Each is cached so it only loads once per session.
function pickDefaultExport(mod: RecordRtcModule): RecordRtcConstructor;
function pickDefaultExport(mod: HarkModule): HarkFactory;
function pickDefaultExport(mod: unknown): unknown {
  return (mod && (readWhisperField(mod, 'default') || mod)) || mod;
}

let _recordRtc: RecordRtcConstructor | null = null;
let _recordRtcPromise: Promise<RecordRtcConstructor> | null = null;
const loadRecordRTC = async () => {
  if (_recordRtc) return _recordRtc;
  if (!_recordRtcPromise) {
    _recordRtcPromise = import('recordrtc').then<RecordRtcConstructor>(pickDefaultExport).catch((err) => {
      // If the chunk fails to load once (transient network/cache issue), allow a later retry.
      _recordRtcPromise = null;
      throw err;
    });
  }
  _recordRtc = await _recordRtcPromise;
  return _recordRtc;
};

let _hark: HarkFactory | null = null;
let _harkPromise: Promise<HarkFactory> | null = null;
const loadHark = async () => {
  if (_hark) return _hark;
  if (!_harkPromise) {
    _harkPromise = import('hark').then<HarkFactory>(pickDefaultExport).catch((err) => {
      _harkPromise = null;
      throw err;
    });
  }
  _hark = await _harkPromise;
  return _hark;
};

// Tunables
const FADE_DURATION_MS = 300;
const SILENCE_THRESHOLD_DB = -45;
const SILENCE_DURATION_MS = 1500;
const MIN_RECORDING_DURATION_MS = 500;

// Recording state machine
export const RECORDING_STATUS = {
  IDLE: 'idle',
  REQUESTING_PERMISSION: 'requesting_permission',
  PERMISSION_DENIED: 'permission_denied',
  READY: 'ready',
  RECORDING: 'recording',
  PAUSED: 'paused',
  PROCESSING: 'processing',
  ERROR: 'error',
};

const readErrorField = (error: unknown, field: 'message' | 'name'): string => {
  if (error instanceof Error) {
    return String(error[field] || '');
  }
  if (error && typeof error === 'object' && field in error) {
    const value = (error as Record<typeof field, unknown>)[field];
    return typeof value === 'string' ? value : '';
  }
  return '';
};

const getErrorName = (error: unknown): string => readErrorField(error, 'name');

const getErrorMessage = (error: unknown, fallback: string): string => readErrorField(error, 'message') || fallback;

export const useWhisper = ({
  // apiKey intentionally unused (worker holds the secret)
  apiKey = '',
  model,
  sessionSlug,
  sessionConfig,
  context,
  workerUrl,
  silenceDetection = true,
  onTranscriptionComplete = () => {},
  onError = () => {},
  onRecordingStop = () => {},
  // NEW: optional silence knobs (non-breaking; defaults preserved)
  silenceThresholdDb,
  silenceDurationMs,
  signInPrompt,
}: UseWhisperOptions = {}) => {
  const effectiveSessionSlug = sessionSlug;
  const effectiveSessionConfig = sessionConfig;
  const [status, setStatus] = useState(RECORDING_STATUS.IDLE);
  const [transcript, setTranscript] = useState({ final: '' });
  // Mirrors the latest transcript so callbacks run outside state updaters, which
  // React may call during render (updating the parent) or more than once.
  const transcriptRef = useRef({ final: '' });
  const writeTranscript = useCallback((next: { final: string }) => {
    transcriptRef.current = next;
    setTranscript(next);
  }, []);
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [lastRecordingTimestamp, setLastRecordingTimestamp] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');

  // refs
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<InstanceType<RecordRtcConstructor> | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechMonitorRef = useRef<ReturnType<HarkFactory> | null>(null);
  const fadeGainNodeRef = useRef<GainNode | null>(null);
  // NEW: expose last session's raw recording (native recorder format)
  const lastRecordingBlobRef = useRef<{ blob: Blob | null; mimeType: string }>({ blob: null, mimeType: '' });

  // NEW: abort controller for the final transcription
  const finalAbortControllerRef = useRef<AbortController | null>(null);

  // NEW: gating/throttle + config + unmount guard
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const isPausedRef = useRef(isPaused);
  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  // NEW: keep latest stopRecording for timeouts/handlers to avoid stale closures
  const stopRecordingRef = useRef<(() => Promise<void>) | null>(null);

  const abortedRef = useRef(false);
  const recordingAttemptRef = useRef(0);
  const startingRef = useRef(false);
  const ownsRecordingAttempt = useCallback(
    (attempt: number) => !abortedRef.current && recordingAttemptRef.current === attempt,
    [],
  );
  const effectiveSilenceThresholdDbRef = useRef(
    typeof silenceThresholdDb === 'number' ? silenceThresholdDb : SILENCE_THRESHOLD_DB,
  );
  const effectiveSilenceDurationMsRef = useRef(
    typeof silenceDurationMs === 'number' ? silenceDurationMs : SILENCE_DURATION_MS,
  );

  useEffect(() => {
    if (typeof silenceThresholdDb === 'number') {
      effectiveSilenceThresholdDbRef.current = silenceThresholdDb;
    }
  }, [silenceThresholdDb]);

  useEffect(() => {
    if (typeof silenceDurationMs === 'number') {
      effectiveSilenceDurationMsRef.current = silenceDurationMs;
    }
  }, [silenceDurationMs]);

  useEffect(() => {
    abortedRef.current = false;
    return () => {
      abortedRef.current = true;
    };
  }, []);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const cleanupResources = useCallback(
    (fromUnmount = false) => {
      // Permission and module loading cannot be aborted. Invalidate their owner
      // synchronously so late results cannot install resources into a newer start.
      recordingAttemptRef.current += 1;
      startingRef.current = false;
      clearSilenceTimer();

      if (finalAbortControllerRef.current) {
        try {
          finalAbortControllerRef.current.abort();
        } catch (e) {
          whisperLog.warn('useWhisper: cleanup', e);
        }
        finalAbortControllerRef.current = null;
      }

      if (speechMonitorRef.current) {
        try {
          speechMonitorRef.current.stop!();
        } catch (e) {
          whisperLog.warn('useWhisper: cleanup', e);
        }
        speechMonitorRef.current = null;
      }
      if (recorderRef.current) {
        try {
          if (recorderRef.current.state !== 'destroyed') {
            recorderRef.current.destroy();
          }
        } catch (e) {
          whisperLog.warn('useWhisper: cleanup', e);
        }
        recorderRef.current = null;
      }
      if (streamRef.current) {
        try {
          streamRef.current.getTracks().forEach((t) => t.stop());
        } catch (e) {
          whisperLog.warn('useWhisper: cleanup', e);
        }
        streamRef.current = null;
      }
      const closingContext = audioContextRef.current;
      audioContextRef.current = null;
      if (closingContext && closingContext.state !== 'closed') {
        closingContext.close().catch((e: unknown) => {
          whisperLog.warn('useWhisper: cleanup', e);
        });
      }
      fadeGainNodeRef.current = null;
      // NEW: reset surfaced blob when tearing down
      lastRecordingBlobRef.current = { blob: null, mimeType: '' };

      if (!fromUnmount) {
        setIsRecording(false);
        setIsPaused(false);
        setIsProcessing(false);
        setStatus((prev) =>
          prev === RECORDING_STATUS.PERMISSION_DENIED ? RECORDING_STATUS.PERMISSION_DENIED : RECORDING_STATUS.IDLE,
        );
      }
    },
    [clearSilenceTimer],
  );

  // Source resets discard audio; ordinary Stop still finalizes and transcribes it.
  const cancelRecording = useCallback(() => cleanupResources(), [cleanupResources]);

  const requestMicrophonePermission = async (attempt: number) => {
    if (statusRef.current === RECORDING_STATUS.PERMISSION_DENIED) {
      setErrorMessage(tr('Microphone permission denied. Please allow microphone access in your browser settings.'));
      return null;
    }

    if (streamRef.current && streamRef.current.active) {
      const tracks = streamRef.current.getAudioTracks();
      if (tracks.length > 0 && tracks.every((t) => t.readyState === 'live')) {
        return streamRef.current;
      }
      try {
        streamRef.current.getTracks().forEach((t) => t.stop());
      } catch (e) {
        whisperLog.warn('useWhisper: cleanup', e);
      }
      streamRef.current = null;
    } else if (streamRef.current && !streamRef.current.active) {
      try {
        streamRef.current.getTracks().forEach((t) => t.stop());
      } catch (e) {
        whisperLog.warn('useWhisper: cleanup', e);
      }
      streamRef.current = null;
    }

    setStatus(RECORDING_STATUS.REQUESTING_PERMISSION);
    setErrorMessage('');
    try {
      const stream = await requestPreferredSpeechMicrophone(navigator.mediaDevices);
      if (!ownsRecordingAttempt(attempt)) {
        stream.getTracks().forEach((track) => track.stop());
        return null;
      }
      streamRef.current = stream;
      setStatus(RECORDING_STATUS.READY);
      return stream;
    } catch (error) {
      if (!ownsRecordingAttempt(attempt)) return null;
      const errorName = getErrorName(error);
      if (errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError') {
        setErrorMessage(tr('Microphone permission denied. Please allow microphone access in your browser settings.'));
        setStatus(RECORDING_STATUS.PERMISSION_DENIED);
      } else if (errorName === 'NotFoundError' || errorName === 'DevicesNotFoundError') {
        setErrorMessage(tr('No microphone found. Please connect a mic or select one in your system/browser settings.'));
        setStatus(RECORDING_STATUS.ERROR);
      } else {
        setErrorMessage(
          tr('Error accessing microphone: {error}', { error: getErrorMessage(error, tr('Unknown microphone error')) }),
        );
        setStatus(RECORDING_STATUS.ERROR);
        onError(error);
      }
      streamRef.current = null;
      return null;
    }
  };

  const setupSilenceDetection = useCallback(
    async (stream: MediaStream, attempt: number) => {
      let hark;
      try {
        hark = await loadHark();
      } catch (error) {
        if (ownsRecordingAttempt(attempt) && statusRef.current === RECORDING_STATUS.RECORDING) throw error;
        return;
      }
      if (!ownsRecordingAttempt(attempt) || statusRef.current !== RECORDING_STATUS.RECORDING) return;
      if (speechMonitorRef.current) {
        try {
          speechMonitorRef.current.stop!();
        } catch (e) {
          whisperLog.warn('useWhisper: cleanup', e);
        }
      }
      const options = { threshold: effectiveSilenceThresholdDbRef.current, interval: 100 };
      speechMonitorRef.current = hark(stream, options);

      speechMonitorRef.current.on('speaking', () => {
        if (!ownsRecordingAttempt(attempt)) return;
        clearSilenceTimer();
      });

      speechMonitorRef.current.on('stopped_speaking', () => {
        if (!ownsRecordingAttempt(attempt)) return;
        if (statusRef.current === RECORDING_STATUS.RECORDING && !isPausedRef.current) {
          clearSilenceTimer();
          silenceTimerRef.current = setTimeout(() => {
            // Use live refs to avoid stale closures and double-check state at fire time
            if (
              ownsRecordingAttempt(attempt) &&
              statusRef.current === RECORDING_STATUS.RECORDING &&
              !isPausedRef.current
            ) {
              stopRecordingRef.current?.();
            }
          }, effectiveSilenceDurationMsRef.current);
        }
      });
    },
    [clearSilenceTimer, ownsRecordingAttempt],
  );

  // The finished recording goes through the shared pipeline, which cuts audio too large or long for one
  // request: as one upload, this 16-bit WAV passes the provider's 25 MB limit at about five minutes.
  const transcribeRecording = useCallback(
    async (audioBlob: Blob) => {
      if (audioBlob.size < 100) throw new Error(tr('Audio blob too small'));
      finalAbortControllerRef.current?.abort();
      const controller = new AbortController();
      finalAbortControllerRef.current = controller;
      try {
        return await transcribeAudio(audioBlob, {
          sessionSlug: effectiveSessionSlug,
          sessionConfig: effectiveSessionConfig,
          context,
          workerUrl,
          model,
          apiKey,
          signal: controller.signal,
          ...(signInPrompt === false ? { prompt: false, preferLocal: false } : {}),
        });
      } catch (error) {
        // A second stop or a reset cancelled this request, and what replaced it reports instead.
        if (controller.signal.aborted) return null;
        throw error;
      } finally {
        if (finalAbortControllerRef.current === controller) finalAbortControllerRef.current = null;
      }
    },
    [apiKey, context, effectiveSessionConfig, effectiveSessionSlug, model, workerUrl, signInPrompt],
  );

  const startRecording = async () => {
    if (abortedRef.current || startingRef.current || recorderRef.current || isRecording || isProcessing) return;
    if (status === RECORDING_STATUS.PAUSED) return;
    startingRef.current = true;
    const attempt = ++recordingAttemptRef.current;

    // Start fetching the recorder library in parallel with the permission prompt.
    const recordRtcPromise = loadRecordRTC();
    // If we return early (permission denied), ensure a rejected chunk load doesn't surface as an unhandled rejection.
    void recordRtcPromise.catch((e) => {
      whisperLog.warn('useWhisper: fallback', e);
    });

    // Abort any in-flight final transcription from a previous session
    if (finalAbortControllerRef.current) {
      try {
        finalAbortControllerRef.current.abort();
      } catch (e) {
        whisperLog.warn('useWhisper: cleanup', e);
      }
      finalAbortControllerRef.current = null;
    }

    setErrorMessage('');
    writeTranscript({ final: '' });
    // NEW: clear last surfaced blob at session start
    lastRecordingBlobRef.current = { blob: null, mimeType: '' };

    try {
      const stream = await requestMicrophonePermission(attempt);
      if (!stream || !ownsRecordingAttempt(attempt)) return;
      const RecordRTC = await recordRtcPromise;
      if (!ownsRecordingAttempt(attempt)) return;

      if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
        audioContextRef.current = new (window.AudioContext || window.webkitAudioContext)();
      } else if (audioContextRef.current.state === 'suspended') {
        await audioContextRef.current.resume();
        if (!ownsRecordingAttempt(attempt)) return;
      }
      const source = audioContextRef.current.createMediaStreamSource(stream);
      const gainNode = audioContextRef.current.createGain();
      gainNode.gain.setValueAtTime(0, audioContextRef.current.currentTime);
      gainNode.gain.linearRampToValueAtTime(1, audioContextRef.current.currentTime + FADE_DURATION_MS / 1000);
      source.connect(gainNode);
      fadeGainNodeRef.current = gainNode;

      const destination = audioContextRef.current.createMediaStreamDestination();
      gainNode.connect(destination);

      recorderRef.current = new RecordRTC(destination.stream, {
        type: 'audio',
        mimeType: 'audio/wav',
        recorderType: RecordRTC.StereoAudioRecorder,
        sampleRate: 44100,
        numberOfAudioChannels: 1,
      });
      recorderRef.current.startRecording();
      startingRef.current = false;
      statusRef.current = RECORDING_STATUS.RECORDING;
      setIsRecording(true);
      setIsPaused(false);
      setStatus(RECORDING_STATUS.RECORDING);
      setLastRecordingTimestamp(Date.now());

      if (silenceDetection) await setupSilenceDetection(stream, attempt);
    } catch (error) {
      if (!ownsRecordingAttempt(attempt)) return;
      setErrorMessage(
        tr('Error starting recording: {error}', { error: getErrorMessage(error, tr('Unknown recording start error')) }),
      );
      setStatus(RECORDING_STATUS.ERROR);
      onError(error);
      cleanupResources();
    } finally {
      if (ownsRecordingAttempt(attempt)) startingRef.current = false;
    }
  };

  const stopRecording = useCallback(async () => {
    if (startingRef.current) {
      cleanupResources();
      return;
    }
    const currentStatus = statusRef.current;
    if (currentStatus !== RECORDING_STATUS.RECORDING && currentStatus !== RECORDING_STATUS.PAUSED) {
      if (!recorderRef.current) return;
    }

    const attempt = recordingAttemptRef.current;
    clearSilenceTimer();

    const duration = Date.now() - lastRecordingTimestamp;
    if (duration < MIN_RECORDING_DURATION_MS && currentStatus !== RECORDING_STATUS.PAUSED) {
      cleanupResources();
      return;
    }

    setIsRecording(false);
    setIsPaused(false);
    statusRef.current = RECORDING_STATUS.PROCESSING;
    setStatus(RECORDING_STATUS.PROCESSING);
    setIsProcessing(true);

    try {
      if (fadeGainNodeRef.current && audioContextRef.current && audioContextRef.current.state === 'running') {
        const t = audioContextRef.current.currentTime;
        fadeGainNodeRef.current.gain.cancelScheduledValues(t);
        fadeGainNodeRef.current.gain.setValueAtTime(fadeGainNodeRef.current.gain.value, t);
        fadeGainNodeRef.current.gain.linearRampToValueAtTime(0, t + FADE_DURATION_MS / 1000);
        await new Promise<void>((resolve) => setTimeout(resolve, FADE_DURATION_MS + 50));
      }

      if (!ownsRecordingAttempt(attempt)) return;
      if (!recorderRef.current) {
        cleanupResources();
        setIsProcessing(false);
        return;
      }

      // Ensure callers awaiting stopRecording() resolve AFTER blob is finalized & refs updated
      const recorder = recorderRef.current;
      await new Promise<void>((resolve) => {
        recorder.stopRecording(async () => {
          if (!ownsRecordingAttempt(attempt) || recorderRef.current !== recorder) {
            resolve();
            return;
          }
          const finalWavBlob = recorder.getBlob();

          if (speechMonitorRef.current) {
            try {
              speechMonitorRef.current.stop!();
            } catch (e) {
              whisperLog.warn('useWhisper: cleanup', e);
            }
            speechMonitorRef.current = null;
          }
          if (streamRef.current) {
            try {
              streamRef.current.getTracks().forEach((track) => track.stop());
            } catch (e) {
              whisperLog.warn('useWhisper: cleanup', e);
            }
            streamRef.current = null;
          }
          if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
            try {
              await audioContextRef.current.close();
            } catch (e) {
              whisperLog.warn('useWhisper: cleanup', e);
            }
            if (!ownsRecordingAttempt(attempt)) {
              resolve();
              return;
            }
            audioContextRef.current = null;
          }

          // NEW: surface the native recorder blob (no re-encode for callers)
          if (finalWavBlob && finalWavBlob.size > 0) {
            lastRecordingBlobRef.current = { blob: finalWavBlob, mimeType: 'audio/wav' };
          } else {
            lastRecordingBlobRef.current = { blob: null, mimeType: '' };
          }

          // NEW: extend onRecordingStop additively with (blob, mimeType)
          try {
            onRecordingStop?.(finalWavBlob || null, finalWavBlob ? 'audio/wav' : '');
          } catch (e) {
            whisperLog.warn('useWhisper: callback', e);
          }

          // Resolve immediately after blob is finalized + refs updated
          resolve();
          if (!ownsRecordingAttempt(attempt)) return;

          // --- continue existing final transcription flow (unchanged for callers) ---
          if (finalWavBlob && finalWavBlob.size > 0) {
            try {
              const finalText = await transcribeRecording(finalWavBlob);
              if (finalText === null || !ownsRecordingAttempt(attempt)) return;
              const merged = mergeTranscript(transcriptRef.current.final, finalText);
              writeTranscript({ final: merged });
              onTranscriptionComplete(merged);
              // Only a transcript returns to ready; a failed one keeps its error below.
              if (ownsRecordingAttempt(attempt)) setStatus(RECORDING_STATUS.READY);
            } catch (apiErr) {
              if (ownsRecordingAttempt(attempt)) {
                // The reason can quote the provider or name an endpoint, so only onError gets it.
                setErrorMessage(tr('Couldn’t transcribe the recording. Try again.'));
                setStatus(RECORDING_STATUS.ERROR);
                onError(apiErr);
                writeTranscript({ final: '' });
              }
            }
          } else {
            writeTranscript({ final: '' });
            setStatus(RECORDING_STATUS.READY);
          }

          if (ownsRecordingAttempt(attempt) && recorderRef.current === recorder) {
            try {
              recorderRef.current.destroy();
            } catch (e) {
              whisperLog.warn('useWhisper: cleanup', e);
            }
            recorderRef.current = null;
          }
          if (ownsRecordingAttempt(attempt)) setIsProcessing(false);
        });
      });
    } catch (error) {
      if (!ownsRecordingAttempt(attempt)) return;
      setErrorMessage(
        tr('Error stopping recording: {error}', { error: getErrorMessage(error, tr('Unknown recording stop error')) }),
      );
      setStatus(RECORDING_STATUS.ERROR);
      onError(error);
      cleanupResources();
      setIsProcessing(false);
    }
  }, [
    clearSilenceTimer,
    cleanupResources,
    lastRecordingTimestamp,
    onError,
    onRecordingStop,
    onTranscriptionComplete,
    ownsRecordingAttempt,
    transcribeRecording,
    writeTranscript,
  ]);

  // Keep latest stopRecording in a ref for any deferred callbacks (e.g., silence timeout)
  useEffect(() => {
    stopRecordingRef.current = stopRecording;
  }, [stopRecording]);

  const pauseRecording = useCallback(async () => {
    if (!isRecording || isPaused || isProcessing) return;
    clearSilenceTimer();

    if (!recorderRef.current) return;

    const attempt = recordingAttemptRef.current;
    const recorder = recorderRef.current;
    try {
      await recorder.pauseRecording();
      if (
        !ownsRecordingAttempt(attempt) ||
        recorderRef.current !== recorder ||
        statusRef.current !== RECORDING_STATUS.RECORDING
      )
        return;
      setIsPaused(true);
      setIsRecording(false);
      statusRef.current = RECORDING_STATUS.PAUSED;
      setStatus(RECORDING_STATUS.PAUSED);

      if (speechMonitorRef.current) {
        try {
          speechMonitorRef.current.stop!();
        } catch (e) {
          whisperLog.warn('useWhisper: cleanup', e);
        }
      }
    } catch (error) {
      if (
        !ownsRecordingAttempt(attempt) ||
        recorderRef.current !== recorder ||
        statusRef.current !== RECORDING_STATUS.RECORDING
      )
        return;
      setErrorMessage(tr('Error pausing: {error}', { error: getErrorMessage(error, tr('Unknown pause error')) }));
      setStatus(RECORDING_STATUS.ERROR);
      onError(error);
    }
  }, [clearSilenceTimer, isRecording, isPaused, isProcessing, onError, ownsRecordingAttempt]);

  const resumeRecording = useCallback(async () => {
    if (!isPaused || isRecording || isProcessing) return;

    if (!recorderRef.current) return;

    const attempt = recordingAttemptRef.current;
    const recorder = recorderRef.current;
    try {
      await recorder.resumeRecording();
      if (
        !ownsRecordingAttempt(attempt) ||
        recorderRef.current !== recorder ||
        statusRef.current !== RECORDING_STATUS.PAUSED
      )
        return;
      setIsPaused(false);
      setIsRecording(true);
      statusRef.current = RECORDING_STATUS.RECORDING;
      setStatus(RECORDING_STATUS.RECORDING);

      if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
        await audioContextRef.current.resume();
        if (
          !ownsRecordingAttempt(attempt) ||
          recorderRef.current !== recorder ||
          statusRef.current !== RECORDING_STATUS.RECORDING
        )
          return;
      }
      if (silenceDetection && streamRef.current) {
        await setupSilenceDetection(streamRef.current, attempt);
      }
    } catch (error) {
      if (
        !ownsRecordingAttempt(attempt) ||
        recorderRef.current !== recorder ||
        ![RECORDING_STATUS.PAUSED, RECORDING_STATUS.RECORDING].includes(statusRef.current)
      )
        return;
      setErrorMessage(tr('Error resuming: {error}', { error: getErrorMessage(error, tr('Unknown resume error')) }));
      setStatus(RECORDING_STATUS.ERROR);
      onError(error);
    }
  }, [isPaused, isRecording, isProcessing, setupSilenceDetection, silenceDetection, onError, ownsRecordingAttempt]);

  useEffect(() => () => cleanupResources(true), [cleanupResources]);

  // NEW: public getter for the last surfaced recording blob
  const getLastRecordingBlob = useCallback(() => lastRecordingBlobRef.current, []);

  return {
    status,
    isRecording,
    isPaused,
    isProcessing,
    transcript,
    errorMessage,
    startRecording,
    stopRecording,
    cancelRecording,
    pauseRecording,
    resumeRecording,
    audioContextRef,
    mediaStreamRef: streamRef,
    // NEW: additive API for audio downloaders
    lastRecordingBlobRef,
    getLastRecordingBlob,
  };
};

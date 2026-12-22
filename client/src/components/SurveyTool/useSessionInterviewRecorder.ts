import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRecordingWakeLock } from '../../utilities/audio/useRecordingWakeLock';
import {
  startSessionRealtimeInterview,
  type RealtimeInterviewSession,
} from '../../utilities/audio/realtimeInterviewClient';
import { tr } from '../../utilities/i18n/translate';
import { fetchWorkerWithAuth } from '../../utilities/worker/workerAuth';
import type { SessionInterviewPanelBaseProps } from './sessionVoiceModeTypes';

type InterviewUser = Pick<SessionInterviewPanelBaseProps, 'account' | 'sessionConfig' | 'context' | 'loginComplete'>;

export function interviewNeedsSignIn(sessionConfig: InterviewUser['sessionConfig']) {
  const policy = sessionConfig?.workerAuthority as Record<string, unknown> | undefined;
  const conditions = (policy?.loginGate as { conditions?: unknown } | undefined)?.conditions;
  const loginRequired =
    Array.isArray(conditions) &&
    conditions.some((condition) => !!condition && typeof condition === 'object' && !Array.isArray(condition));
  return (
    policy?.version === 1 &&
    Array.isArray(policy.participantScopes) &&
    policy.participantScopes.includes('ai') &&
    (loginRequired || !(Array.isArray(policy.anonymousScopes) && policy.anonymousScopes.includes('ai')))
  );
}

export function useInterviewFetch(
  workerUrl: string,
  sessionSlug: string,
  { account, sessionConfig, context, loginComplete }: InterviewUser,
) {
  const membersOnly = interviewNeedsSignIn(sessionConfig);

  // A fresh copy of the same session must not restart a pending opening.
  const latest = useRef({ sessionConfig, context });
  useEffect(() => {
    latest.current = { sessionConfig, context };
  }, [sessionConfig, context]);

  return useMemo<typeof fetch | undefined>(() => {
    if (!membersOnly || !loginComplete || !account || !workerUrl) return undefined;
    return (url, init) =>
      fetchWorkerWithAuth(url, init, {
        ...latest.current,
        sessionSlug,
        workerUrl,
        requireAccount: String(account),
        allowDemoFallback: false,
        // Loading the opening is a background read, even though the Worker takes a POST.
        prompt: init?.method === 'POST' && String(url).split('?')[0].endsWith('/realtime/call'),
      });
  }, [membersOnly, loginComplete, account, workerUrl, sessionSlug]);
}

export type RecorderState = 'idle' | 'starting' | 'recording' | 'paused' | 'reconnecting' | 'stopping';

type Options = {
  sessionSlug: string;
  fetchImpl?: typeof fetch;
  resolveWorkerUrl: () => Promise<string>;
  onStatus: (value: string) => void;
  onError: (value: string) => void;
  onTranscript: (value: string) => void;
};

export function useSessionInterviewRecorder({
  sessionSlug,
  fetchImpl,
  resolveWorkerUrl,
  onStatus,
  onError,
  onTranscript,
}: Options) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const sessionRef = useRef<RealtimeInterviewSession | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const stateRef = useRef<RecorderState>('idle');
  const [recordingState, setRecordingState] = useState<RecorderState>('idle');
  const { wakeLockHeld } = useRecordingWakeLock(
    recordingState === 'recording' || recordingState === 'paused' || recordingState === 'reconnecting',
  );
  const [recordingElapsedSeconds, setElapsed] = useState(0);
  const update = useCallback((value: RecorderState) => {
    stateRef.current = value;
    if (mountedRef.current) setRecordingState(value);
  }, []);
  const dispose = useCallback(() => {
    const session = sessionRef.current;
    const controller = controllerRef.current;
    controllerRef.current = null;
    sessionRef.current = null;
    mediaStreamRef.current = null;
    void session?.stop().catch(() => {});
    controller?.abort();
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      dispose();
    };
  }, [dispose]);
  useEffect(() => {
    if (recordingState !== 'recording') return;
    const timer = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
    return () => clearInterval(timer);
  }, [recordingState]);

  const start = async (instructions: string) => {
    if (stateRef.current !== 'idle' || !audioRef.current) return false;
    const audioElement = audioRef.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    const current = () => controllerRef.current === controller && !controller.signal.aborted;
    update('starting');
    setElapsed(0);
    onError('');
    onStatus(tr('Connecting'));
    onTranscript('');
    try {
      const workerUrl = await resolveWorkerUrl();
      if (!current()) return false;
      const session = await startSessionRealtimeInterview({
        workerUrl,
        sessionSlug,
        instructions,
        fetchImpl,
        audioElement,
        signal: controller.signal,
        onStatus: (value) => {
          if (current()) onStatus(value);
        },
        onError: (error) => {
          if (current()) {
            onError(error.message);
            onStatus(tr('Error'));
          }
        },
        onTranscript: (value) => {
          if (current()) onTranscript(value);
        },
        onRecordingState: (value) => {
          if (!current()) return;
          if (value === 'stopped') {
            sessionRef.current = null;
            mediaStreamRef.current = null;
            if (stateRef.current !== 'stopping') update('idle');
          } else update(value);
        },
      });
      if (!current()) {
        await session.stop();
        return false;
      }
      sessionRef.current = session;
      mediaStreamRef.current = session.mediaStream;
      return true;
    } catch (error) {
      if (!current()) return false;
      update('idle');
      const message = error instanceof Error ? error.message : tr('Could not start the interview. Try again.');
      onError(
        /worker.*(url|configured)/i.test(message)
          ? tr('{message} Ask the session owner to configure the Worker URL.', { message })
          : message,
      );
      onStatus(tr('Error'));
      return false;
    }
  };

  const stop = async () => {
    if (stateRef.current === 'stopping' || !sessionRef.current) return null;
    const session = sessionRef.current;
    const controller = controllerRef.current;
    update('stopping');
    onStatus(tr('Ending'));
    // Invalidate every callback before teardown; stop captures the transcript already received.
    controllerRef.current = null;
    const result = session.stop();
    controller?.abort();
    sessionRef.current = null;
    mediaStreamRef.current = null;
    try {
      return await result;
    } finally {
      update('idle');
    }
  };
  const suspend = useCallback(() => {
    const transcript = sessionRef.current?.getTranscript() || '';
    // Closing preserves review state, but must cancel even a pending connection.
    dispose();
    update('idle');
    return transcript;
  }, [dispose, update]);
  const pause = () => sessionRef.current?.pause();
  const resume = () => sessionRef.current?.resume();
  const appendInstructions = (content: string) => sessionRef.current?.appendInstructions?.(content) || false;
  return {
    wakeLockHeld,
    appendInstructions,
    audioRef,
    mediaStreamRef,
    recordingState,
    recordingElapsedSeconds,
    start,
    stop,
    pause,
    resume,
    suspend,
  };
}

/** @file SetupVoice.tsx: Talk it through on /new: a voice call with OpenAI that fills in the page as it goes. */
import { useEffect, useRef, useState } from 'react';

import { DEFAULT_AI_MODELS } from '@ce-shared/aiDefaults.mjs';
import { fitReasoningEffort, inferAiProviderFromModel, isOpenAiReasoningModel } from '@ce-shared/aiModelFamily.mjs';
import { isLiveInterviewModel } from '@ce-shared/realtimeInterviewConfig.mjs';
import {
  diffSessionTemplates,
  sessionTemplateFromDraft,
  type SessionTemplate,
  type SessionTemplateGiven,
} from '@ce-shared/sessionTemplate.mjs';
import { answerToolCalls, connectToOpenAi } from '../../../utilities/audio/openAiDirectVoice';
import type { SetupVoiceModel } from '../../../utilities/audio/openAiVoiceKey';
import {
  startSessionRealtimeInterview,
  type RealtimeInterviewSession,
  type RealtimeInterviewTurn,
} from '../../../utilities/audio/realtimeInterviewClient';
import { tr } from '../../../utilities/i18n/translate';
import { TemplateChanges } from './SessionTemplateTools';
import { setupSectionDomId, type SetupSectionKey } from './SetupPrimitives';
import {
  VOICE_SETUP_TOOLS,
  VOICE_SETUP_OPENING,
  buildVoiceSetupBrief,
  buildVoiceSetupDelegateBrief,
  runVoiceSetupTool,
} from './voiceSetupBrief';
import setupStyles from './SessionSetup.module.scss';
import styles from './SetupVoice.module.scss';

// The section of the page that shows each field a call may change.
const SECTION_OF: Record<string, SetupSectionKey> = {
  sessionName: 'basics',
  sessionInfo: 'basics',
  sessionContext: 'context',
  contextCardsEnabled: 'context',
  questions: 'questions',
  groupCreationPolicy: 'groups',
  defaultGroupTags: 'groups',
  interviewModeEnabled: 'participation',
  interviewMode: 'participation',
  sessionEndsAt: 'participation',
  questionsGenPrompt: 'ai',
  analysisCardEnabled: 'ai',
};

type Phase = 'connecting' | 'live' | 'ended' | 'dropped' | 'micRefused' | 'noMic' | 'micBusy' | 'failed';

const PHASE_TEXT: Partial<Record<Phase, string>> = {
  ended: tr('Call ended. Its changes are in the form below: look them over, then press Create.'),
  dropped: tr('The call dropped. Its changes so far are in the form below; start again to go on.'),
  micRefused: tr('Microphone access was refused. Allow it for this site in your browser, then start again.'),
  noMic: tr('No microphone was found. Connect one, then start again.'),
  micBusy: tr('The microphone is in use or can’t be read. Close other apps using it, then start again.'),
};
// The browser's name for each microphone failure, before the call ever connects.
const MIC_PHASE: Record<string, Phase> = {
  NotAllowedError: 'micRefused',
  SecurityError: 'micRefused',
  NotFoundError: 'noMic',
  OverconstrainedError: 'noMic',
  NotReadableError: 'micBusy',
};

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

// The page's fast model where it is OpenAI's, else the default: on Live it makes the changes the voice hands it.
const delegateOf = (draft: unknown) => {
  const chosen = String(asRecord(asRecord(asRecord(asRecord(draft).ai).models).fast).model ?? '').trim();
  const model = chosen && inferAiProviderFromModel(chosen) === 'openai' ? chosen : DEFAULT_AI_MODELS.fast;
  return {
    model,
    ...(isOpenAiReasoningModel(model) ? { reasoning: { effort: fitReasoningEffort(model, 'low') } } : {}),
  };
};

type Props = {
  /** The OpenAI key typed on the page; it goes only to OpenAI. */
  apiKey: string;
  /** The voice model the key check found. */
  model: SetupVoiceModel;
  /** The page's draft as it stands. */
  draft: unknown;
  /** Applies a change as Import applies a template's given fields. */
  onApply: (given: SessionTemplateGiven) => void;
  /** The sections the latest change touched, to mark on the page. */
  onChanged: (sections: SetupSectionKey[]) => void;
  onClose: () => void;
};

export default function SetupVoice({ apiKey, model, draft, onApply, onChanged, onClose }: Props) {
  const [phase, setPhase] = useState<Phase>('connecting');
  const [error, setError] = useState('');
  // A change OpenAI could not make during the call; the voice may not say so itself.
  const [missed, setMissed] = useState('');
  const [turns, setTurns] = useState<RealtimeInterviewTurn[]>([]);
  const [startedFrom, setStartedFrom] = useState<SessionTemplate | null>(null);
  const [attempt, setAttempt] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const transcriptRef = useRef<HTMLOListElement>(null);
  const sessionRef = useRef<RealtimeInterviewSession | null>(null);
  // This attempt's: Hang up aborts it, so a call still connecting never goes live and a late tool call changes nothing.
  const controllerRef = useRef<AbortController | null>(null);
  const checked = sessionTemplateFromDraft(draft);
  const template = checked.ok ? checked.template : null;
  // Told to the model when the draft itself fails the check, for the person to fix on the page.
  const problemRef = useRef('');
  problemRef.current = checked.ok
    ? ''
    : checked.errors
        .slice(0, 3)
        .map((error) => error.message)
        .join(' ');
  // The draft each tool call changes: the page's, and any change it has not rendered yet.
  const latestRef = useRef(template);
  latestRef.current = template;
  const props = useRef({ apiKey, model, draft, onApply, onChanged });
  props.current = { apiKey, model, draft, onApply, onChanged };

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    let micError = '';
    const { apiKey: key, model: voice, draft: start } = props.current;
    const live = isLiveInterviewModel(voice);
    const from = latestRef.current;
    setStartedFrom(from);
    setPhase('connecting');
    setTurns([]);
    setError('');
    setMissed('');
    const runTool = (name: string, args: string) => {
      // A call ended or replaced while its answer waited: nothing more from it reaches the page.
      // i18n-ignore: told to the AI, not shown
      if (controller.signal.aborted) return JSON.stringify({ ok: false, error: 'The call has ended.' });
      const outcome = runVoiceSetupTool(latestRef.current, name, args, problemRef.current);
      if (outcome.given) {
        const { format: _format, ...given } = outcome.given;
        const current = latestRef.current;
        // As the page applies it: the interview settings given join those already set.
        latestRef.current = current && {
          ...current,
          ...(given as Partial<SessionTemplate>),
          ...(given.interviewMode ? { interviewMode: { ...current.interviewMode, ...given.interviewMode } } : {}),
        };
        props.current.onApply(outcome.given);
        props.current.onChanged([
          ...new Set(
            Object.keys(given)
              .map((field) => SECTION_OF[field])
              .filter(Boolean),
          ),
        ]);
      }
      return outcome.output;
    };
    const getUserMedia = (constraints: MediaStreamConstraints) =>
      navigator.mediaDevices.getUserMedia(constraints).catch((reason: unknown) => {
        micError = reason instanceof DOMException ? reason.name : '';
        throw reason;
      });
    void startSessionRealtimeInterview({
      instructions: buildVoiceSetupBrief({ live, template: from }),
      openingInstruction: VOICE_SETUP_OPENING,
      connect: connectToOpenAi({
        apiKey: key,
        model: voice,
        tools: VOICE_SETUP_TOOLS,
        delegate: { ...delegateOf(start), instructions: buildVoiceSetupDelegateBrief(from) },
      }),
      onEvent: answerToolCalls(live, runTool, (reason) => {
        if (!controller.signal.aborted) setMissed(reason || tr('OpenAI gave no reason.'));
      }),
      audioElement: audioRef.current!,
      signal: controller.signal,
      onError: () => setPhase('dropped'),
      onTranscript: (_transcript, next) => setTurns(next),
      mediaDevices: navigator.mediaDevices ? { getUserMedia } : undefined,
    }).then(
      (session) => {
        // Closed while it connected: the call ends at once.
        if (controller.signal.aborted) {
          void session.stop();
          return;
        }
        sessionRef.current = session;
        setPhase((current) => (current === 'connecting' ? 'live' : current));
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setPhase(MIC_PHASE[micError] || 'failed');
        setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      controller.abort();
      void sessionRef.current?.stop();
      sessionRef.current = null;
    };
  }, [attempt]);

  // The transcript stays in place and shows its latest line.
  useEffect(() => {
    const list = transcriptRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [turns]);

  const changes = startedFrom && template ? diffSessionTemplates(startedFrom, template) : [];
  const hangUp = () => {
    controllerRef.current?.abort();
    void sessionRef.current?.stop();
    sessionRef.current = null;
    setPhase('ended');
    // Down to the first part of the form the call changed: one page, read top to bottom.
    const first = changes.map((change) => SECTION_OF[change.path.split('.')[0]]).find(Boolean);
    if (first)
      document.getElementById(setupSectionDomId(first))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const ended = phase !== 'connecting' && phase !== 'live';
  const message =
    PHASE_TEXT[phase] ||
    (phase === 'failed' ? error : '') ||
    (phase === 'live' && missed
      ? tr('A change may not have been made: {reason} Check the page, and say it again if it is missing.', {
          reason: missed,
        })
      : '');

  return (
    <section className={styles.voice} aria-labelledby="ce-setup-voice-title" data-testid="ce-setup-voice">
      <div className={styles.voiceHeader}>
        <h2 id="ce-setup-voice-title" className={styles.voiceTitle}>
          {tr('Talk it through')}
        </h2>
        {phase === 'connecting' || phase === 'live' ? (
          <span className={styles.voiceStatus} role="status" data-testid="ce-setup-voice-status">
            {phase === 'live' ? <span className={styles.listening} aria-hidden="true" /> : null}
            {/* Not the client's own steps, which speak of an interviewer. */}
            {phase === 'live' ? tr('Listening') : tr('Connecting…')}
          </span>
        ) : null}
        <div className={setupStyles.buttonRow}>
          {ended ? (
            <>
              <button
                type="button"
                className={setupStyles.button}
                data-testid="ce-setup-voice-again"
                onClick={() => setAttempt((count) => count + 1)}
              >
                {tr('Start again')}
              </button>
              <button type="button" className={setupStyles.button} data-testid="ce-setup-voice-close" onClick={onClose}>
                {tr('Close')}
              </button>
            </>
          ) : (
            <button type="button" className={setupStyles.button} data-testid="ce-setup-voice-hang-up" onClick={hangUp}>
              {tr('Hang up')}
            </button>
          )}
        </div>
      </div>
      {message ? (
        <p
          className={phase === 'ended' ? setupStyles.hint : setupStyles.errorText}
          role={phase === 'ended' ? 'status' : 'alert'}
          data-testid="ce-setup-voice-message"
        >
          {message}
        </p>
      ) : null}
      {turns.length ? (
        <ol
          className={styles.transcript}
          ref={transcriptRef}
          aria-label={tr('Conversation')}
          data-testid="ce-setup-voice-transcript"
        >
          {turns.map((turn) => (
            <li key={turn.itemId} className={styles.turn}>
              <span className={styles.speaker}>{turn.role === 'interviewer' ? tr('Assistant') : tr('You')}</span>
              <span>{turn.text}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {changes.length ? (
        <div data-testid="ce-setup-voice-changes">
          <h3 className={styles.changesTitle}>{tr('Changes since the call started')}</h3>
          <TemplateChanges changes={changes} />
        </div>
      ) : null}
      <p className={setupStyles.hint}>{tr('Nothing is created until you press Create.')}</p>
      <audio ref={audioRef} hidden />
    </section>
  );
}

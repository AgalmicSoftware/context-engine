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
  groupRealtimeInterviewTurns,
  startSessionRealtimeInterview,
  type RealtimeInterviewRecordingState,
  type RealtimeInterviewSession,
  type RealtimeInterviewTurn,
} from '../../../utilities/audio/realtimeInterviewClient';
import { displayLocale, tr, trPlural } from '../../../utilities/i18n/translate';
import { WORKER_GROUP_JOIN_LABELS } from '../../Shared/WorkerGroupJoinChoiceHelp';
import { SessionListeningWaveform } from '../../SurveyTool/SessionListeningWaveform';
import { applySessionTemplateToDraft } from '../sessionWizardDraftState';
import { summarizeResults } from './SetupPolicySections';
import { readVoiceOptions, type VoiceForm } from './voiceSetupOptions';
import { setupSectionDomId, type SetupSectionKey } from './SetupPrimitives';
import {
  VOICE_SETUP_TOOLS,
  VOICE_SETUP_OPENING,
  buildVoiceSetupBrief,
  buildVoiceSetupDelegateBrief,
  type VoiceSetupOutcome,
} from './voiceSetupBrief';
import {
  ACCESS_BRIEF,
  ACCESS_OPENING,
  GROUP_ACCESS_TOOLS,
  groupAccessCall,
  type GroupAccess,
} from './groupAccessVoice';
import { voiceDraftCall, type DraftProposal } from './voiceDraftCall';
import { VoiceChangeReview } from './VoiceChangeReview';
import setupStyles from './SessionSetup.module.scss';
import styles from './SetupVoice.module.scss';

// The section of the page that shows each field a call may change.
const SECTION_OF: Record<string, SetupSectionKey> = {
  appearance: 'basics',
  sessionHeader: 'basics',
  sessionName: 'basics',
  sessionModeProfile: 'results',
  ai: 'ai',
  defaultTags: 'ai',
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

const sectionForChange = ({ path }: { path: string }): SetupSectionKey =>
  path === 'interviewMode.realtimeModel' ? 'ai' : SECTION_OF[path.split('.')[0]];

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
  access?: GroupAccess;
  /** Only available on /new. Credentials and publication are outside these controls. */
  form?: Omit<VoiceForm, 'draft'> & {
    onWorker?: (next: NonNullable<VoiceForm['worker']>) => void;
    onAnalysis?: (index: number, enabled: boolean) => void;
    onOptions: (next: VoiceForm['draft']) => void;
    onGroups: (next: NonNullable<VoiceForm['groups']>) => void;
  };
  /** Applies a change as Import applies a template's given fields. */
  onApply: (given: SessionTemplateGiven, removedQuestionIndex?: number) => void;
  /** The sections the latest change touched, to mark on the page. */
  onChanged: (sections: SetupSectionKey[]) => void;
  onClose: () => void;
};

export default function SetupVoice({ apiKey, model, draft, form, access, onApply, onChanged, onClose }: Props) {
  const accessRef = useRef(access);
  accessRef.current = access;
  const [phase, setPhase] = useState<Phase>('connecting');
  const [micState, setMicState] = useState<RealtimeInterviewRecordingState>('recording');
  const [error, setError] = useState('');
  // A change OpenAI could not make during the call; the voice may not say so itself.
  const [missed, setMissed] = useState('');
  const [review, setReview] = useState<DraftProposal[]>([]);
  const reviewRef = useRef<ReturnType<typeof voiceDraftCall> | null>(null);
  const [turns, setTurns] = useState<RealtimeInterviewTurn[]>([]);
  const [showTranscript, setShowTranscript] = useState(false);
  const [startedFrom, setStartedFrom] = useState<SessionTemplate | null>(null);
  const [changedSections, setChangedSections] = useState<Set<SetupSectionKey>>(new Set());
  const [attempt, setAttempt] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const transcriptRef = useRef<HTMLOListElement>(null);
  const followTranscript = useRef(true);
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
  const formRef = useRef<VoiceForm>({ draft: asRecord(draft) });
  formRef.current = { ...form, draft: asRecord(draft) };
  const latestRef = useRef(template);
  latestRef.current = template;
  const props = useRef({ apiKey, model, draft, form, onApply, onChanged });
  props.current = { apiKey, model, draft, form, onApply, onChanged };

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    let micError = '';
    const { apiKey: key, model: voice, draft: start } = props.current;
    const live = isLiveInterviewModel(voice);
    const from = latestRef.current;
    setStartedFrom(from);
    setChangedSections(new Set());
    setPhase('connecting');
    setMicState('recording');
    setTurns([]);
    setShowTranscript(false);
    setError('');
    setMissed('');
    const mark = (sections: SetupSectionKey[]) => {
      setChangedSections((previous) => new Set([...previous, ...sections]));
      props.current.onChanged(sections);
    };
    const apply = (outcome: VoiceSetupOutcome) => {
      const controls = props.current.form;
      if (controls && outcome.groups) {
        formRef.current.groups = outcome.groups;
        controls.onGroups(outcome.groups);
        mark(['groups']);
      }
      if (controls && outcome.options) {
        const next = { ...outcome.options.draft };
        // Options never edit the link. Preserve the one the name just generated.
        if (Object.hasOwn(formRef.current.draft, 'slug')) next.slug = formRef.current.draft.slug;
        const updated = sessionTemplateFromDraft(next);
        if (updated.ok) latestRef.current = updated.template;
        formRef.current.draft = next;
        const { analysis, worker } = outcome.options;
        if (analysis) {
          controls.onAnalysis?.(analysis.index, analysis.enabled);
          formRef.current.attachments = formRef.current.attachments?.map((entry, i) =>
            i === analysis.index ? { ...entry, analyze: analysis.enabled } : entry,
          );
        }
        if (worker) {
          controls.onWorker?.(worker);
          formRef.current.worker = worker;
        }
        controls.onOptions(next);
        mark(outcome.options.sections);
      }
      if (outcome.given) {
        const { format: _format, ...given } = outcome.given;
        const current = latestRef.current;
        // As the page applies it: the interview settings given join those already set.
        latestRef.current = current && {
          ...current,
          ...(given as Partial<SessionTemplate>),
          ...(given.interviewMode ? { interviewMode: { ...current.interviewMode, ...given.interviewMode } } : {}),
        };
        if (controls) formRef.current.draft = applySessionTemplateToDraft(outcome.given, formRef.current.draft);
        if (outcome.removedQuestionIndex === undefined) props.current.onApply(outcome.given);
        else props.current.onApply(outcome.given, outcome.removedQuestionIndex);
        if (current && latestRef.current) {
          const edits = diffSessionTemplates(current, latestRef.current);
          mark([...new Set(edits.map(sectionForChange).filter(Boolean))]);
        }
      }
    };
    const draftCall = voiceDraftCall(
      () => ({
        template: latestRef.current,
        form: props.current.form ? formRef.current : undefined,
        problem: problemRef.current,
      }),
      apply,
      setReview,
      controller.signal,
    );
    reviewRef.current = draftCall;
    const getUserMedia = (constraints: MediaStreamConstraints) =>
      navigator.mediaDevices.getUserMedia(constraints).catch((reason: unknown) => {
        micError = reason instanceof DOMException ? reason.name : '';
        throw reason;
      });
    const currentOptions = props.current.form ? '\n' + JSON.stringify(readVoiceOptions(formRef.current)) : '';
    const management = accessRef.current ? groupAccessCall(() => accessRef.current!, controller.signal) : null;
    const handlers = management ?? draftCall;
    const answer = answerToolCalls(live, handlers.run, (reason) => {
      if (!controller.signal.aborted) setMissed(reason || tr('OpenAI gave no reason.'));
    });
    void startSessionRealtimeInterview({
      instructions: management ? ACCESS_BRIEF : buildVoiceSetupBrief({ live, template: from }) + currentOptions,
      openingInstruction: management ? ACCESS_OPENING : VOICE_SETUP_OPENING,
      connect: connectToOpenAi({
        apiKey: key,
        model: voice,
        tools: management ? GROUP_ACCESS_TOOLS : VOICE_SETUP_TOOLS,
        delegate: {
          ...delegateOf(start),
          instructions: management ? ACCESS_BRIEF : buildVoiceSetupDelegateBrief(from) + currentOptions,
        },
      }),
      onEvent: (event, send) => {
        handlers.observe(event);
        return answer(event, send);
      },
      audioElement: audioRef.current!,
      signal: controller.signal,
      onRecordingState: (state) => {
        if (!controller.signal.aborted) setMicState(state);
      },
      onError: () => {
        if (controller.signal.aborted) return;
        controller.abort();
        streamRef.current = null;
        setPhase('dropped');
      },
      onTranscript: (_transcript, next) => {
        if (!controller.signal.aborted) setTurns(next);
      },
      mediaDevices: navigator.mediaDevices ? { getUserMedia } : undefined,
    }).then(
      (session) => {
        // Closed while it connected: the call ends at once.
        if (controller.signal.aborted) {
          void session.stop();
          return;
        }
        sessionRef.current = session;
        streamRef.current = session.mediaStream;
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
      streamRef.current = null;
    };
  }, [attempt]);

  // Follow the latest words unless the reader has scrolled up to an earlier turn.
  useEffect(() => {
    const list = transcriptRef.current;
    if (list && showTranscript && followTranscript.current) list.scrollTop = list.scrollHeight;
  }, [turns, showTranscript]);

  const changes = startedFrom && template ? diffSessionTemplates(startedFrom, template) : [];
  const changed = new Set(changes.map(({ path }) => path.split('.')[0]));
  const sections = new Set([...changedSections, ...changes.map(sectionForChange).filter(Boolean)]);
  const count = template?.questions.length || 0;
  const date = template?.sessionEndsAt ? new Date(template.sessionEndsAt) : null;
  const details: Array<[SetupSectionKey, string, string?]> = [];
  if (changed.has('sessionName')) details.push(['basics', tr('Name'), template?.sessionName]);
  if (changed.has('sessionInfo')) details.push(['basics', tr('Description'), template?.sessionInfo]);
  if (sections.has('basics') && !details.length) details.push(['basics', tr('Basics')]);
  if (sections.has('context')) details.push(['context', tr('Context')]);
  if (sections.has('questions'))
    details.push(['questions', trPlural(count, '{count} question', '{count} questions', { count })]);
  if (sections.has('groups'))
    details.push([
      'groups',
      tr('Groups'),
      form?.groups?.map((g) => g.label + ' (' + WORKER_GROUP_JOIN_LABELS[g.joinMode] + ')').join(', '),
    ]);
  if (changed.has('sessionEndsAt'))
    details.push([
      'participation',
      tr('End time'),
      date && Number.isFinite(date.valueOf())
        ? date.toLocaleString(displayLocale(), {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            timeZoneName: 'short',
          })
        : tr('(empty)'),
    ]);
  else if (sections.has('participation')) details.push(['participation', tr('Participation')]);
  if (sections.has('results')) details.push(['results', tr('Results visibility'), summarizeResults(asRecord(draft))]);
  if (sections.has('access')) details.push(['access', tr('Access and identity')]);
  if (sections.has('hosting')) details.push(['hosting', tr('Hosting and storage')]);
  if (changes.some(({ path }) => path === 'interviewMode.realtimeModel'))
    details.push(['ai', tr('Interview voice model'), template?.interviewMode.realtimeModel]);
  else if (sections.has('ai')) details.push(['ai', tr('AI')]);
  const goTo = (key: SetupSectionKey) => {
    props.current.onChanged([key]);
    document.getElementById(setupSectionDomId(key))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const hangUp = () => {
    controllerRef.current?.abort();
    void sessionRef.current?.stop();
    sessionRef.current = null;
    streamRef.current = null;
    setPhase('ended');
    if (sections.has('questions')) goTo('questions');
  };
  const ended = phase !== 'connecting' && phase !== 'live';
  const connecting = phase === 'connecting' || micState === 'reconnecting';
  const paused = micState === 'paused';
  const showWaveform =
    phase === 'live' &&
    ('AudioContext' in window || 'webkitAudioContext' in window) &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const message =
    (access && (phase === 'ended' || phase === 'dropped') ? tr('Call ended.') : PHASE_TEXT[phase]) ||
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
          {access ? tr('Finish group setup by voice') : tr('Talk it through')}
        </h2>
        {phase === 'connecting' || phase === 'live' ? (
          <span className={styles.voiceStatus} role="status" data-testid="ce-setup-voice-status">
            {phase === 'live' && !paused && !connecting ? (
              <span className={styles.listening} aria-hidden="true" />
            ) : null}
            {/* Not the client's own steps, which speak of an interviewer. */}
            {connecting ? tr('Connecting…') : paused ? tr('Paused') : tr('Listening')}
          </span>
        ) : null}
        {showWaveform ? (
          <div className={styles.waveform} aria-hidden="true" data-testid="ce-setup-voice-waveform">
            <SessionListeningWaveform streamRef={streamRef} isActive isPaused={paused || connecting} />
          </div>
        ) : null}
        <div className={setupStyles.buttonRow}>
          {turns.length ? (
            <button
              type="button"
              className={`${setupStyles.button} ${styles.transcriptToggle}`}
              aria-expanded={showTranscript}
              aria-controls="ce-setup-voice-transcript"
              data-testid="ce-setup-voice-transcript-toggle"
              onClick={() => {
                followTranscript.current = true;
                setShowTranscript((open) => !open);
              }}
            >
              {tr('Transcript')}
            </button>
          ) : null}
          {ended ? (
            <>
              {!access && (
                <button
                  type="button"
                  className={setupStyles.button}
                  data-testid="ce-setup-voice-again"
                  onClick={() => setAttempt((count) => count + 1)}
                >
                  {tr('Start again')}
                </button>
              )}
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
          id="ce-setup-voice-transcript"
          hidden={!showTranscript}
          tabIndex={0}
          className={styles.transcript}
          ref={transcriptRef}
          onScroll={({ currentTarget }) => {
            followTranscript.current =
              currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 8;
          }}
          aria-label={tr('Conversation')}
          data-testid="ce-setup-voice-transcript"
        >
          {showTranscript &&
            groupRealtimeInterviewTurns(turns).map((turn) => (
              <li key={turn.itemId} className={styles.turn}>
                <span className={styles.speaker}>{turn.role === 'interviewer' ? tr('Assistant') : tr('You')}</span>
                <span>{turn.text}</span>
              </li>
            ))}
        </ol>
      ) : null}
      {review.length && !ended ? (
        <VoiceChangeReview
          changes={review}
          decide={(yes) => {
            const result = reviewRef.current?.decide(yes);
            if (result && JSON.parse(result).error) setMissed(tr('Review the current draft and ask again.'));
          }}
        />
      ) : null}
      {details.length ? (
        <div data-testid="ce-setup-voice-changes">
          <h3 className={styles.changesTitle}>{tr('Changes since the call started')}</h3>
          <ul className={styles.changes}>
            {details.map(([key, label, value]) => (
              <li key={key + label}>
                <button type="button" onClick={() => goTo(key)}>
                  {label}
                </button>
                {value ? (
                  <>
                    {' '}
                    <span>{value}</span>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {!access && <p className={setupStyles.hint}>{tr('Nothing is created until you press Create.')}</p>}
      <audio ref={audioRef} hidden />
    </section>
  );
}

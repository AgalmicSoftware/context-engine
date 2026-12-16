// i18n-ignore-file: tool protocol messages for the two voice models
import { sessionSlugForName } from '../sessionWizardUrlSupport';
import type { SessionTemplate } from '@ce-shared/sessionTemplate.mjs';
import { runVoiceSetupTool, type VoiceSetupOutcome } from './voiceSetupBrief';
import type { VoiceForm } from './voiceSetupOptions';
import { confirmationSpeech } from './confirmationSpeech';
import { applySessionTemplateToDraft } from '../sessionWizardDraftState';
import { sessionTemplateFromDraft } from '@ce-shared/sessionTemplate.mjs';

type Snapshot = { template: SessionTemplate | null; problem: string; form?: VoiceForm };
export type DraftProposal = {
  name: string;
  input: Record<string, unknown>;
  outcome: VoiceSetupOutcome;
  removedGroup?: string;
};
type Pending = {
  original: string;
  attached?: Array<File | undefined>;
  withLink?: string;
  next: Snapshot;
  actions: DraftProposal[];
  until: number;
};
const ordinaryOptions = new Set([
  'colorScheme',
  'headerImage',
  'defaultTags',
  'reasoningEffort',
  'transcriptionModel',
  'everydayModel',
  'thinkingModel',
  'sessionAgentModel',
]);
const ordinaryFields = new Set([
  'sessionName',
  'sessionInfo',
  'questionsGenPrompt',
  'defaultGroupTags',
  'sessionContext',
  'interviewMode',
]);
const ordinaryInterview = new Set([
  'openingMode',
  'openingPrompt',
  'steeringPrompt',
  'realtimeModel',
  'autoRegenerate',
  'allowManualRefresh',
  'questionGrowthPercent',
  'followNewQuestions',
  'recordingQuestionCount',
  'recordingQuestionTiming',
  'questionOrder',
]);

function needsReview(name: string, input: Record<string, unknown>) {
  if (name === 'set_options') return Object.keys(input).some((k) => !ordinaryOptions.has(k));
  if (name === 'set_fields')
    return (
      Object.keys(input).some((k) => !ordinaryFields.has(k)) ||
      Object.keys(input.interviewMode || {}).some((k) => !ordinaryInterview.has(k))
    );
  if (name === 'change_group')
    return Object.keys(input).some(
      (k) => !['number', 'name', 'description', 'tags', 'category', 'imageUrl', 'documentURLs'].includes(k),
    );
  return ![
    'add_question',
    'change_question',
    'remove_question',
    'move_question',
    'add_context_link',
    'set_end_time',
  ].includes(name);
}

// Stage successive calls from a single spoken request against a private draft.
// read_draft always reads the real page. An edit made there invalidates the preview.
function preview(source: Snapshot, outcome: VoiceSetupOutcome): Snapshot {
  const draft =
    outcome.options?.draft ??
    (outcome.given
      ? applySessionTemplateToDraft(outcome.given, source.form?.draft ?? source.template ?? undefined)
      : source.form?.draft);
  const checked = draft ? sessionTemplateFromDraft(draft) : null;
  const analysis = outcome.options?.analysis;
  return {
    ...source,
    template: checked?.ok ? checked.template : source.template,
    form: source.form && {
      ...source.form,
      draft: draft ?? source.form.draft,
      groups: outcome.groups ?? source.form.groups,
      worker: outcome.options?.worker ?? source.form.worker,
      attachments: source.form.attachments?.map((entry, i) =>
        analysis?.index === i ? { ...entry, analyze: analysis.enabled } : entry,
      ),
    },
  };
}

// The template is derived from form.draft. Its order can differ across normalisation.
const snapshot = ({ form, template, problem }: Snapshot) => JSON.stringify([form ?? template, problem]);
// The name can change in the same tool batch. The form derives its link
// after React renders. Only that exact automatic change may finish later.
function withDerivedLink(state: Snapshot) {
  if (!state.form) return;
  const { form } = state;
  const slug = sessionSlugForName(form.draft.sessionName);
  if (!slug || form.draft.slug === slug) return;
  return snapshot({ ...state, form: { ...form, draft: { ...form.draft, slug } } });
}
function matches(task: Pending, state: Snapshot) {
  if (task.attached?.some((file, i) => state.form?.attachments?.[i]?.file !== file)) return false;
  const value = snapshot(state);
  return value === task.original || value === task.withLink;
}
const failed = (error: string) => JSON.stringify({ ok: false, applied: false, error });
export function voiceDraftCall(
  current: () => Snapshot,
  apply: (outcome: VoiceSetupOutcome) => void,
  show: (changes: DraftProposal[]) => void,
  signal: AbortSignal,
) {
  let pending: Pending | undefined;
  const speech = confirmationSpeech(() => !!pending);
  const clear = () => {
    if (pending) show([]);
    pending = undefined;
    speech.reset();
  };
  signal.addEventListener('abort', clear, { once: true });
  const decide = (approve: boolean) => {
    if (!pending || signal.aborted) return failed('No draft change is waiting for approval.');
    const task = pending;
    clear();
    if (!approve) return JSON.stringify({ ok: true, cancelled: true, applied: false });
    if (Date.now() > task.until || !matches(task, current()))
      return failed(
        'The draft changed or the request expired. No changes were applied. Check the draft and ask again.',
      );
    for (const { outcome } of task.actions) apply(outcome);
    return JSON.stringify({ ok: true, applied: true, nextStep: 'Read the draft before describing the saved choices.' });
  };
  const run = (name: string, args: string) => {
    if (signal.aborted) return failed('The call has ended.');
    if (name === 'cancel_changes') return decide(false);
    if (name === 'confirm_changes') {
      if (!speech.matches('Confirm changes')) {
        clear();
        return failed('No new spoken confirmation. Nothing was applied. Ask again.');
      }
      return decide(true);
    }
    const original = current();
    if (pending && (!matches(pending, original) || Date.now() > pending.until)) clear();
    const reading = name === 'read_draft' || name === 'explain_setting';
    const state = reading ? original : (pending?.next ?? original);
    const outcome = runVoiceSetupTool(state.template, name, args, state.problem, state.form);
    if (reading || !(outcome.given || outcome.options || outcome.groups)) return outcome.output;
    const input = JSON.parse(args || '{}');
    if (!pending && !needsReview(name, input)) {
      apply(outcome);
      return outcome.output;
    }
    const removedGroup = name === 'remove_group' ? state.form?.groups?.[Number(input.number) - 1]?.label : undefined;
    const actions = [...(pending?.actions ?? []), { name, input, outcome, removedGroup }];
    pending = {
      original: snapshot(original),
      attached: original.form?.attachments?.map((item) => item.file),
      withLink: withDerivedLink(original),
      actions,
      next: preview(state, outcome),
      until: Date.now() + 120000,
    };
    speech.reset();
    show(actions);
    return JSON.stringify({
      ok: true,
      applied: false,
      needsConfirmation: true,
      ask: 'Read back the proposed changes and who gains access. Ask the organiser to say “Confirm changes” or choose Apply changes on the page. Wait for their reply.',
    });
  };
  return { run, observe: speech.observe, decide };
}

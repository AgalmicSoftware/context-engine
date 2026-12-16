import { tr } from '../../../utilities/i18n/translate';
import { WORKER_GROUP_JOIN_LABELS } from '../../Shared/WorkerGroupJoinChoiceHelp';
import { summarizeResults } from './SetupPolicySections';
import type { DraftProposal } from './voiceDraftCall';
import styles from './SessionSetup.module.scss';

const labels: Record<string, string> = {
  sessionName: tr('Name'),
  sessionEndsAt: tr('End time'),
  agentInstructions: tr('Instructions for AI agents'),
  sessionAgentGeneralInstructions: tr('{style} instructions', { style: tr('General') }),
  sessionAgentDetailedInstructions: tr('{style} instructions', { style: tr('Detailed') }),
  sessionAgentModel: tr('Session Agent model'),
  headerImage: tr('Image'),
  colorScheme: tr('Color scheme'),
  defaultGroupTags: tr('Group tags'),
  defaultTags: tr('Tags'),
  steeringPrompt: tr('Interview steering prompt'),
  openingMode: tr('Opening question'),
  autoRegenerate: tr('Regenerate opening when the question bank grows'),
  allowManualRefresh: tr('Allow admins to regenerate the opening'),
  followNewQuestions: tr('Check for new session questions during interviews'),
  questionGrowthPercent: tr('Question growth threshold (%)'),
  questionOrder: tr('Question order'),
  recordingQuestionCount: tr('Group recording questions'),
  recordingQuestionTiming: tr('Group recording questions'),
  reasoningEffort: tr('Reasoning effort'),
  transcriptionModel: tr('Transcription'),
  description: tr('Description'),
  imageUrl: tr('Image'),
  documentURLs: tr('Reference URLs'),
  tags: tr('Tags'),
  label: tr('Name'),
  prompt: tr('Question prompt'),
  type: tr('Type'),
  options: tr('Options'),
  singleSelect: tr('Pick one'),
  scale: tr('Rating'),
  voiceCredits: tr('Voice credits'),
  sessionInfo: tr('Description'),
  category: tr('Group category'),
  questionsGenPrompt: tr('Question generation prompt'),
  sessionContext: tr('Context'),
  openingPrompt: tr('Owner opening question'),
  realtimeModel: tr('Interview voice model'),
  everydayModel: tr('Everyday'),
  thinkingModel: tr('Thinking'),
  name: tr('Name'),
  researchEnabled: tr('Enable AI draft research'),
  perWalletPerDay: tr('Authenticated requests per wallet per day'),
  perAnonymousIpPerDay: tr('Anonymous requests per IP per day'),
  allowedOrigins: tr('Allowed origins'),
  embeddedDeployHelperEnabled: tr('Enable embedded deploy-helper on this worker'),
  analyze: tr('Analyze with the session’s AI'),
  visibleTo: tr('Visible to'),
  groups: tr('Groups'),
  publicLink: tr('Public link'),
  googleSignInEnabled: tr('Offer Google sign-in'),
  manualInputEnabled: tr('Manual input'),
  groupCreationPolicy: tr('Who can create groups'),
  groupMemberCeiling: tr('Most members in a group'),
  groupSuggestionData: tr('Suggest groups to join'),
  interviewModeEnabled: tr('Voice interviews and AI prefill'),
  analysisCardEnabled: tr('Analysis card'),
  contextCardsEnabled: tr('Context cards'),
  shareDraftChangesByDefault: tr('Share AI draft changes for research by default'),
  keepDraftTextForAdmins: tr('Keep AI draft text for admins'),
  researchDetail: tr('AI draft research detail'),
  hiddenDraftShare: tr('Hidden AI drafts'),
  dataNote: tr('Where the data goes'),
  voiceSessionContext: tr('Interviewer reads the session context'),
  showFidelityScore: tr('Show participants how well their AI predicted them'),
  showFidelityResults: tr('Show “How well AIs predicted people” in Results'),
  suggestGroups: tr('Suggest groups to join'),
  suggestQuestions: tr('Suggest new question drafts from interview evidence'),
  joinMatchingGroups: tr('Join matching groups'),
  fidelityMinimumPeople: tr('Smallest group shown'),
  sessionAgentEnabled: tr('Session Agent'),
  sessionAgentHistory: tr('Record chats'),
  sessionAgentAnyoneCanAsk: tr('Anyone can ask'),
  sessionAgentAnsweredOnly: tr('Only people who have answered can ask'),
  sessionAgentAudience: tr('Audience'),
  sessionAgentAudienceGroup: tr('Group'),
  sessionAgentMinAnswers: tr('Minimum answers'),
  resultsVisibility: tr('Who sees results'),
  hideSmallGroups: tr('Hide small groups in summaries'),
  minGroupSize: tr('Smallest group shown'),
  encryptedReaders: tr('Access rules'),
  encryption: tr('Encryption'),
  sbtPermissions: tr('SBTs grant permissions'),
  hosting: tr('Runs on'),
  registryChainId: tr('Registry network'),
  agentHttp: tr('Agents (HTTP API)'),
  exportScope: tr('Export'),
  openrouterZdr: tr('Zero data retention'),
  everydayProvider: tr('Everyday'),
  thinkingProvider: tr('Thinking'),
  sessionAgentProvider: tr('Session Agent'),
  memberVisibility: tr('Who can see members'),
  removalAuth: tr('Who can remove members'),
  memberLimit: tr('Member limit'),
  joinEndsAt: tr('Join deadline'),
};
function valueText(value: unknown): string {
  if (typeof value === 'boolean') return value ? tr('On') : tr('Off');
  if (Array.isArray(value)) return value.map(valueText).join(', ') || tr('None');
  if (typeof value === 'object' && value) return Object.values(value).map(valueText).join(' · ') || tr('None');
  return String(value ?? '').trim() || tr('None');
}
function ruleText(value: unknown) {
  const rule = value as Record<string, unknown>;
  if (rule.existingSbt)
    return (
      tr('SBT holders') + ' #' + String(rule.existingSbt) + (rule.sbtMatch ? ' · ' + valueText(rule.sbtMatch) : '')
    );
  if (rule.groups) return tr('Groups') + ' · ' + valueText(rule.groups);
  if (rule.role) return tr('Session role') + ' · ' + valueText(rule.role);
  if (rule.scope === 'ai') return tr('Anyone signed in');
  return tr('Permission scope') + ' · ' + valueText(rule.scope);
}
function ruleList(value: Record<string, unknown>) {
  const mode = value.match === 'all' ? tr('All rules match') : tr('Any rule matches');
  return [mode, ...(value.conditions as unknown[]).map(ruleText)].join(' · ');
}
function summary({ name, input, outcome, removedGroup }: DraftProposal) {
  const rows: string[] = [];
  if (name === 'remove_group')
    return [tr('Remove {group}', { group: removedGroup || tr('Group {number}', { number: Number(input.number) }) })];
  if (name === 'set_encrypted_readers') return [tr('Access rules') + ' · ' + ruleList(input)];
  if (name === 'set_agent_audiences') {
    const audiences = input.audiences as Record<string, unknown>[];
    return audiences.length
      ? audiences.map(
          (a, i) =>
            tr('Session Agent') +
            ' ' +
            (i + 1) +
            ' · ' +
            (a.answers === 'general' ? tr('General') : tr('Detailed')) +
            ' · ' +
            ruleList(a),
        )
      : [tr('Session Agent') + ' · ' + tr('Admins only')];
  }
  if (name === 'remove_question') return [tr('Remove question {number}', { number: Number(input.number) })];
  if (name === 'change_question') rows.push(tr('Question {number}', { number: Number(input.number) }));
  if (name === 'set_context_file') rows.push(tr('File') + ' ' + String(input.number));
  if (name === 'add_context_link') rows.push(tr('Context') + ' · ' + String(input.url));
  if (outcome.groups) {
    const groups =
      name === 'add_groups'
        ? (input.names as string[]).map((label) =>
            outcome.groups?.find((g) => g.label.toLowerCase() === label.trim().toLowerCase()),
          )
        : [outcome.groups[Number(input.number) - 1]];
    const members = groups.flatMap((g) => (g ? [g.label + ' (' + WORKER_GROUP_JOIN_LABELS[g.joinMode] + ')'] : []));
    if (members.length) rows.push(members.join(', '));
  }
  if (outcome.options?.sections.includes('results')) rows.push(summarizeResults(outcome.options.draft));
  if (name === 'set_end_time') return [tr('End time') + ' · ' + String(JSON.parse(outcome.output).local)];
  const append = (fields: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'interviewMode') append(value as Record<string, unknown>);
      else if (key === 'recordingQuestionTiming')
        rows.push(labels[key] + ' · ' + (value === 'chunk' ? tr('every 3 minutes') : tr('once, at the end')));
      else if (key === 'sessionEndsAt' && typeof value === 'string' && value)
        rows.push(labels[key] + ' · ' + new Date(value).toLocaleString());
      else if (!['resultsVisibility', 'joinMode', 'number', 'names', 'url'].includes(key)) {
        const label = Object.hasOwn(labels, key) ? labels[key] : key.replace(/([A-Z])/g, ' $1').toLowerCase();
        rows.push(label + ' · ' + valueText(value));
      }
    }
  };
  append(input);
  return rows;
}

export function VoiceChangeReview({ changes, decide }: { changes: DraftProposal[]; decide: (yes: boolean) => void }) {
  return (
    <div role="group" aria-labelledby="ce-review-title" data-testid="ce-setup-voice-review">
      <div aria-live="polite">
        <strong id="ce-review-title">{tr('Apply these changes to the draft?')}</strong>
        <ul>
          {changes.flatMap(summary).map((row, i) => (
            <li key={i}>{row}</li>
          ))}
        </ul>
        <p className={styles.hint}>{tr('You can also say “Confirm changes”.')}</p>
      </div>
      <div className={styles.buttonRow}>
        <button type="button" className={styles.button} onClick={() => decide(true)}>
          {tr('Apply changes')}
        </button>
        <button type="button" className={styles.button} onClick={() => decide(false)}>
          {tr('Cancel')}
        </button>
      </div>
    </div>
  );
}

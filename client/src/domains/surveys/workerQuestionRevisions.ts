// Only the settings editor needs the complete history and the ability to publish corrections.
import { isSessionAdmin } from '../../utilities/session/sessionCapabilityProjection';
import { forgetHeldToken, heldSessionToken } from '../../utilities/worker/workerAuthTokenCache';
import { fetchWorkerCanonicalSessionBootstrap } from '../../utilities/session/sessionWorkerDiscovery';
import { readWorkerCapabilities } from '../../utilities/worker/workerCapabilities';
import { STORAGE_RESOURCE_KEYS } from '../../utilities/storage/storageRefs';
import { resolveWorkerCanonicalStorageTarget } from './workerCanonicalStorageTarget';
import { questionAudience, uploadQuestionRevision } from './workerCanonicalAuthoringPort';
import {
  type WorkerCanonicalMetadataHydrationDeps,
  type WorkerCanonicalMetadataHydrationInput,
  type WorkerCanonicalMetadataRow,
  loadWorkerCanonicalMetadata,
} from './workerCanonicalMetadataHydrationPort';

type UnknownRecord = Record<string, unknown>;
const readString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

type Wording = { prompt: string; createdAtMs: number };
export type PublishedQuestionWording = Wording & {
  id: string;
  ref: string;
  canEdit: boolean;
  canShare: boolean;
  choices: string[];
  history: Wording[];
};
type WordingDeps = WorkerCanonicalMetadataHydrationDeps & {
  uploadData?: Parameters<typeof uploadQuestionRevision>[3];
  readCurrentConfig?: () => Promise<UnknownRecord>;
};

const readQuestionVersions = async (input: WorkerCanonicalMetadataHydrationInput, deps: WordingDeps) => {
  if (!isSessionAdmin(input.sessionConfig, input.account)) throw new Error('question_correction_requires_admin');
  const target = resolveWorkerCanonicalStorageTarget(input);
  const capabilities = await (deps.readWorkerCapabilities || readWorkerCapabilities)(
    target.workerUrl,
    target.sessionSlug,
  );
  const support =
    capabilities.features.includes('upload_authority_stamps') &&
    !capabilities.session?.unavailable.some((item) => item.operation === 'admin_correction');
  const { rows } = await loadWorkerCanonicalMetadata(STORAGE_RESOURCE_KEYS.QUESTIONS, input, deps, 'wording');
  const audience = questionAudience(target.sessionConfig);
  const byId = new Map<string, WorkerCanonicalMetadataRow[]>();
  // Already ordered by time and storage id, just as in the participant view.
  // The first upload wins until an administrator publishes a replacement.
  for (const row of rows) {
    if ('hidden' in row) continue;
    const versions = byId.get(row.id);
    if (!versions) byId.set(row.id, [row]);
    else if (row.uploadAuthority === 'admin') {
      // The cards use the winning revision's position. Move its whole history there in Admin too.
      byId.delete(row.id);
      versions.push(row);
      byId.set(row.id, versions);
    }
  }
  const wording = (row: WorkerCanonicalMetadataRow): Wording => ({
    prompt: readString(row.payload.prompt),
    createdAtMs: row.createdAtMs,
  });
  return Array.from(byId.values(), (versions) => {
    const current = versions[versions.length - 1];
    const canEdit = support && !!current.correctable && (!current.audienceKey || !!audience);
    // Publishing the same wording to the group is not a text revision.
    const changes = versions.filter((row, i) => !i || wording(row).prompt !== wording(versions[i - 1]).prompt);
    const question: PublishedQuestionWording = {
      ...wording(current),
      id: current.id,
      ref: current.storageRefId,
      canEdit,
      canShare: canEdit && !!audience && current.audienceKey !== audience.key,
      choices: Array.isArray(current.payload.options) ? current.payload.options.map(readString).filter(Boolean) : [],
      history: changes.slice(0, -1).reverse().map(wording),
    };
    return { question, payload: current.payload };
  });
};

export const loadPublishedQuestionWordings = async (
  input: WorkerCanonicalMetadataHydrationInput,
  deps: WordingDeps = {},
): Promise<PublishedQuestionWording[]> => (await readQuestionVersions(input, deps)).map(({ question }) => question);

// A stale Admin tab must not change the audience by saving a correction.
const checkedQuestionTarget = async (input: WorkerCanonicalMetadataHydrationInput, deps: WordingDeps) => {
  if (!isSessionAdmin(input.sessionConfig, input.account)) throw new Error('question_correction_requires_admin');
  const original = resolveWorkerCanonicalStorageTarget(input);
  const config = deps.readCurrentConfig
    ? await deps.readCurrentConfig()
    : (
        await fetchWorkerCanonicalSessionBootstrap({
          sessionSlug: original.sessionSlug,
          expectedSessionId: original.sessionId,
          workerQueryValue: original.workerUrl,
          memberToken: heldSessionToken,
          onRejectedToken: forgetHeldToken,
        })
      ).config;
  const current = { ...input, sessionConfig: config };
  const target = resolveWorkerCanonicalStorageTarget(current);
  if (
    target.sessionId !== original.sessionId ||
    target.workerUrl !== original.workerUrl ||
    config.privateSession ||
    questionAudience(config)?.key !== questionAudience(original.sessionConfig)?.key
  )
    throw new Error('question_audience_changed');
  return current;
};

export const correctPublishedQuestion = async (
  input: WorkerCanonicalMetadataHydrationInput,
  selected: Pick<PublishedQuestionWording, 'id' | 'ref'> & { shareWithInvitees?: boolean },
  prompt: string,
  deps: WordingDeps = {},
): Promise<string> => {
  // Re-read immutable versions just before sending. A hidden or superseded
  // question needs a new review, never a second copy under a fresh id.
  const checked = await checkedQuestionTarget(input, deps);
  const current = (await readQuestionVersions(checked, deps)).find(({ question }) => question.id === selected.id);
  if (!current?.question.canEdit || current.question.ref !== selected.ref) throw new Error('question_correction_stale');
  if (current.question.canShare !== (selected.shareWithInvitees === true)) throw new Error('question_correction_stale');
  return uploadQuestionRevision(checked, current.payload, { prompt }, deps.uploadData);
};

// A change of the session gate cannot grant access to existing rows with
// stricter rules. Only an admin can explicitly reissue reviewed questions.
export const sharePublishedQuestions = async (
  input: WorkerCanonicalMetadataHydrationInput,
  selected: PublishedQuestionWording[],
  deps: WordingDeps = {},
): Promise<void> => {
  const original = resolveWorkerCanonicalStorageTarget(input);
  const audience = questionAudience(original.sessionConfig);
  if (
    !audience ||
    !isSessionAdmin(original.sessionConfig, input.account) ||
    !selected.length ||
    new Set(selected.map((row) => row.id)).size !== selected.length
  )
    throw new Error('invalid_question_audience');
  const current = await checkedQuestionTarget(input, deps);
  const rows = await readQuestionVersions(current, deps);
  const byId = new Map(rows.map((entry) => [entry.question.id, entry]));
  const approved = selected.map((row) => {
    const entry = byId.get(row.id);
    if (!entry?.question.canShare || entry.question.ref !== row.ref || entry.question.prompt !== row.prompt)
      throw new Error('question_correction_stale');
    return entry.payload;
  });
  for (const payload of approved)
    await uploadQuestionRevision(current, payload, { shareWithInvitees: true }, deps.uploadData);
};

import { utils } from 'ethers';
import { sessionAccessGroups } from '../../utilities/session/sessionGroupAccess';
import type { SessionModeProfile } from '../../utilities/session/sessionModeProfile';
import {
  type WorkerCanonicalAuthoringTarget,
  QUESTION_AUDIENCE_TAG,
  resolveWorkerCanonicalAuthoringTarget,
  resolveWorkerCanonicalStorageTarget,
} from './workerCanonicalStorageTarget';
import { uploadDataToSessionStorage } from '../../utilities/storage/storageClient';
import {
  STORAGE_BACKENDS,
  STORAGE_RESOURCE_KEYS,
  normalizeStorageRef,
  type StorageRef,
} from '../../utilities/storage/storageRefs';
import { tr } from '../../utilities/i18n/translate';
import { newQuestionId, withQuestionContentHash } from '../../utilities/shared/questionUtils.mjs';

type UnknownRecord = Record<string, unknown>;

type WorkerCanonicalAuthoringInput = {
  account?: unknown;
  providerLike?: unknown;
  questions?: unknown;
  sessionConfig?: unknown;
  sessionSlug?: unknown;
};

type WorkerCanonicalSurveyAuthoringInput = WorkerCanonicalAuthoringInput & {
  survey?: unknown;
};

type UploadData = typeof uploadDataToSessionStorage;

// Returns a check for whether readers already see a question under its id
// with the same content (the metadata hydration port provides it).
type LoadPublishedQuestionMatcher = (
  input: WorkerCanonicalAuthoringInput,
) => Promise<(question: UnknownRecord) => boolean>;

type WorkerCanonicalAuthoringDeps = {
  loadPublishedQuestionMatcher?: LoadPublishedQuestionMatcher;
  uploadData?: UploadData;
};

type UploadedWorkerQuestion = {
  questionId: string;
  resource: typeof STORAGE_RESOURCE_KEYS.QUESTIONS;
  // Absent when another author already published this exact question.
  storageRef?: StorageRef;
  alreadyPublished?: true;
  // The draft's own id, where the question is stored under another (a session with random IDs).
  draftQuestionId?: string;
};

export type WorkerCanonicalQuestionsAuthoringResult = WorkerCanonicalAuthoringTarget & {
  uploadedQuestions: UploadedWorkerQuestion[];
  workerCanonicalSubmission: true;
};

export type WorkerCanonicalSurveyAuthoringResult = WorkerCanonicalQuestionsAuthoringResult & {
  surveyStorageRef: StorageRef;
  /** The survey's question ids as stored, when a question went under another id than its draft's. */
  storedQuestionIds?: unknown[];
};

const isRecord = (value: unknown): value is UnknownRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

// Session Workers let only an id's first author or a session admin upload it
// again, and refuse ids a session admin hid.
const STORAGE_ID_OWNED = 'storage_resource_id_owned';
const STORAGE_ID_HIDDEN = 'storage_resource_id_hidden';

// In a session with random question IDs, a Worker refuses a second readable
// question with the same content, naming the first, and refuses a stored
// question uploaded again with other wording.
const QUESTION_CONTENT_EXISTS = 'question_content_exists';
const QUESTION_CONTENT_CHANGED = 'question_content_changed';

const readUploadRejectionReason = (error: unknown): string =>
  isRecord(error) && typeof error.reason === 'string' ? error.reason : '';

const describeQuestionPrompt = (question: UnknownRecord): string => {
  const prompt = typeof question.prompt === 'string' ? question.prompt.trim() : '';
  if (!prompt || prompt === '[encrypted]') return '';
  return prompt.length > 80 ? `${prompt.slice(0, 77)}...` : prompt;
};

const requireRecord = (value: unknown, error: string): UnknownRecord => {
  if (!isRecord(value)) throw new Error(error);
  return value;
};

const requireStorageRef = (value: unknown, resource: string): StorageRef => {
  const source = isRecord(value) ? value : {};
  const storageRef = normalizeStorageRef(source.storageRef || source, {
    fallbackBackend: STORAGE_BACKENDS.CLOUDFLARE,
    resource,
  });
  if (!storageRef || storageRef.backend !== STORAGE_BACKENDS.CLOUDFLARE) {
    throw new Error(`worker_authoring_${resource}_storage_ref_missing`);
  }
  return storageRef;
};

const buildStorageTags = ({
  resource,
  resourceId,
  sessionId,
  sessionSlug,
}: {
  resource: string;
  resourceId: string;
  sessionId: string;
  sessionSlug: string;
}) => [
  { name: 'CE-SessionId', value: sessionId },
  { name: 'CE-SessionSlug', value: sessionSlug },
  { name: 'CE-Resource', value: resource },
  { name: 'CE-ResourceId', value: resourceId },
];

// The label only prevents repeat sharing. The Worker enforces the explicit
// per-question rule as well as whichever session rule applies when it is read.
export const questionAudience = (config: UnknownRecord) => {
  const profile = config.sessionModeProfile as SessionModeProfile | undefined;
  const groups = profile && sessionAccessGroups(profile);
  if (!groups?.length || config.privateSession) return null;
  return {
    key: utils.id(JSON.stringify([...groups].sort())),
    accessConditions: profile?.storage.payloadAccessControl?.accessConditions,
  };
};

const uploadQuestionVersion = (
  target: WorkerCanonicalAuthoringTarget,
  context: Pick<WorkerCanonicalAuthoringInput, 'account' | 'providerLike'>,
  questionId: string,
  payload: UnknownRecord,
  uploadData: UploadData,
  revision = false,
  audience = questionAudience(target.sessionConfig),
) =>
  uploadData(payload, 'json', {
    sessionSlug: target.sessionSlug,
    sessionConfig: target.sessionConfig,
    context,
    workerUrl: target.workerUrl,
    // New questions use the Worker's session default. Only revisions need an explicit rule.
    ...(revision && audience ? { accessConditions: audience.accessConditions } : {}),
    tags: [
      ...buildStorageTags({
        resource: STORAGE_RESOURCE_KEYS.QUESTIONS,
        resourceId: questionId,
        sessionId: target.sessionId,
        sessionSlug: target.sessionSlug,
      }),
      ...(audience ? [{ name: QUESTION_AUDIENCE_TAG, value: audience.key }] : []),
    ],
    contentType: 'application/json',
    resource: STORAGE_RESOURCE_KEYS.QUESTIONS,
  });

// A correction keeps the id and the first wording's content hash. It must
// never take the new-question path that can retry under a different id.
export const uploadQuestionRevision = async (
  input: WorkerCanonicalAuthoringInput,
  previous: UnknownRecord,
  change: { prompt: string } | { shareWithInvitees: true },
  uploadData: UploadData = uploadDataToSessionStorage,
): Promise<string> => {
  const target = resolveWorkerCanonicalStorageTarget(input);
  const id = String(previous.id || '');
  const audience = questionAudience(target.sessionConfig);
  const sharing = 'shareWithInvitees' in change;
  if (
    !id ||
    previous.sessionSlug !== target.sessionSlug ||
    (sharing ? !audience : !change.prompt.trim() || change.prompt.trim() === previous.prompt)
  )
    throw new Error('invalid_question_correction');
  const payload = sharing ? previous : { ...previous, prompt: change.prompt.trim() };
  const stored = await uploadQuestionVersion(
    target,
    { account: input.account, providerLike: input.providerLike },
    id,
    payload,
    uploadData,
    true,
    audience,
  );
  return requireStorageRef(stored, STORAGE_RESOURCE_KEYS.QUESTIONS).id;
};

const uploadQuestions = async ({
  account,
  deps,
  providerLike,
  questions,
  target,
}: {
  account?: unknown;
  deps: WorkerCanonicalAuthoringDeps;
  providerLike?: unknown;
  questions?: unknown;
  target: WorkerCanonicalAuthoringTarget;
}): Promise<UploadedWorkerQuestion[]> => {
  const rows = Array.isArray(questions) ? questions : [];
  if (!rows.length) throw new Error('worker_authoring_questions_missing');
  const uploadData = deps.uploadData || uploadDataToSessionStorage;
  const uploadedQuestions: UploadedWorkerQuestion[] = [];
  // Read the session's questions at most once, on the first id another author owns.
  let publishedQuestionMatcher: Promise<((question: UnknownRecord) => boolean) | null> | null = null;
  const isAlreadyPublished = async (payload: UnknownRecord): Promise<boolean> => {
    const loadMatcher = deps.loadPublishedQuestionMatcher;
    if (!loadMatcher) return false;
    publishedQuestionMatcher ??= loadMatcher({
      account,
      providerLike,
      sessionConfig: target.sessionConfig,
      sessionSlug: target.sessionSlug,
    }).catch(() => null);
    const matches = await publishedQuestionMatcher;
    return !!matches && matches(payload);
  };
  for (const value of rows) {
    const question = requireRecord(value, 'worker_authoring_question_invalid');
    const draftQuestionId = String(question.id || question.questionId || '').trim();
    if (!draftQuestionId) throw new Error('worker_authoring_question_id_missing');
    const upload = (questionId: string) => {
      // With random IDs a readable question carries its content hash; any other session's stays as it was.
      const payload = withQuestionContentHash(target.sessionConfig, {
        ...question,
        id: questionId,
        sessionId: target.sessionId,
        sessionSlug: target.sessionSlug,
      });
      return {
        payload,
        sent: uploadQuestionVersion(target, { account, providerLike }, questionId, payload, uploadData),
      };
    };
    let questionId = draftQuestionId;
    for (;;) {
      const { payload, sent } = upload(questionId);
      const stored = { questionId, ...(questionId === draftQuestionId ? {} : { draftQuestionId }) };
      try {
        const storageRef = requireStorageRef(await sent, STORAGE_RESOURCE_KEYS.QUESTIONS);
        uploadedQuestions.push({ ...stored, resource: STORAGE_RESOURCE_KEYS.QUESTIONS, storageRef });
        break;
      } catch (error) {
        const reason = readUploadRejectionReason(error);
        // Another author owns this id. It counts as already published only when
        // the stored question readers see has this same content; otherwise the
        // Worker's refusal stands.
        if (reason === STORAGE_ID_OWNED && (await isAlreadyPublished(payload))) {
          uploadedQuestions.push({ ...stored, resource: STORAGE_RESOURCE_KEYS.QUESTIONS, alreadyPublished: true });
          break;
        }
        const existingId = isRecord(error) && typeof error.questionId === 'string' ? error.questionId : '';
        const hidden =
          reason === STORAGE_ID_HIDDEN ||
          (reason === QUESTION_CONTENT_EXISTS && isRecord(error) && error.hidden === true);
        // The session already has this question under another id: that one is the question.
        if (reason === QUESTION_CONTENT_EXISTS && existingId && !hidden) {
          uploadedQuestions.push({
            questionId: existingId,
            draftQuestionId,
            resource: STORAGE_RESOURCE_KEYS.QUESTIONS,
            alreadyPublished: true,
          });
          break;
        }
        // A draft published once and then reworded is a new question, as it always was.
        if (reason === QUESTION_CONTENT_CHANGED && questionId === draftQuestionId) {
          questionId = newQuestionId();
          continue;
        }
        if (hidden) {
          const prompt = describeQuestionPrompt(question);
          throw new Error(
            prompt
              ? tr('This question was hidden by the session admin and can\'t be published again: "{prompt}".', {
                  prompt,
                })
              : tr("This question was hidden by the session admin and can't be published again."),
          );
        }
        throw error;
      }
    }
  }
  return uploadedQuestions;
};

export const publishWorkerCanonicalQuestions = async (
  input: WorkerCanonicalAuthoringInput = {},
  deps: WorkerCanonicalAuthoringDeps = {},
): Promise<WorkerCanonicalQuestionsAuthoringResult> => {
  const target = resolveWorkerCanonicalAuthoringTarget(input);
  const uploadedQuestions = await uploadQuestions({
    account: input.account,
    deps,
    providerLike: input.providerLike,
    questions: input.questions,
    target,
  });
  return {
    ...target,
    uploadedQuestions,
    workerCanonicalSubmission: true,
  };
};

export const publishWorkerCanonicalSurvey = async (
  input: WorkerCanonicalSurveyAuthoringInput = {},
  deps: WorkerCanonicalAuthoringDeps = {},
): Promise<WorkerCanonicalSurveyAuthoringResult> => {
  const target = resolveWorkerCanonicalAuthoringTarget(input);
  const survey = requireRecord(input.survey, 'worker_authoring_survey_invalid');
  const surveyId = String(survey.surveyID || survey.id || '').trim();
  if (!surveyId) throw new Error('worker_authoring_survey_id_missing');
  const uploadedQuestions = await uploadQuestions({
    account: input.account,
    deps,
    providerLike: input.providerLike,
    questions: input.questions,
    target,
  });
  const uploadData = deps.uploadData || uploadDataToSessionStorage;
  // A question stored under another id than its draft's is listed under the stored one.
  const storedIds = new Map(
    uploadedQuestions.flatMap(({ draftQuestionId, questionId }) =>
      draftQuestionId ? [[draftQuestionId.toLowerCase(), questionId] as const] : [],
    ),
  );
  const storedQuestionIds =
    storedIds.size && Array.isArray(survey.questionIDs)
      ? survey.questionIDs.map((id) => storedIds.get(String(id).toLowerCase()) || id)
      : null;
  const uploadedSurvey = await uploadData(
    {
      ...survey,
      ...(storedQuestionIds ? { questionIDs: storedQuestionIds } : {}),
      surveyID: surveyId,
      sessionId: target.sessionId,
      sessionSlug: target.sessionSlug,
    },
    'json',
    {
      sessionSlug: target.sessionSlug,
      sessionConfig: target.sessionConfig,
      context: {
        account: input.account,
        providerLike: input.providerLike,
      },
      workerUrl: target.workerUrl,
      tags: buildStorageTags({
        resource: STORAGE_RESOURCE_KEYS.SURVEYS,
        resourceId: surveyId,
        sessionId: target.sessionId,
        sessionSlug: target.sessionSlug,
      }),
      contentType: 'application/json',
      resource: STORAGE_RESOURCE_KEYS.SURVEYS,
    },
  ).catch((error: unknown) => {
    if (readUploadRejectionReason(error) === STORAGE_ID_HIDDEN) {
      throw new Error(tr("This survey was hidden by the session admin and can't be published again."));
    }
    throw error;
  });
  return {
    ...target,
    uploadedQuestions,
    ...(storedQuestionIds ? { storedQuestionIds } : {}),
    surveyStorageRef: requireStorageRef(uploadedSurvey, STORAGE_RESOURCE_KEYS.SURVEYS),
    workerCanonicalSubmission: true,
  };
};

export const workerCanonicalAuthoringPort = {
  publishQuestions: publishWorkerCanonicalQuestions,
  publishSurvey: publishWorkerCanonicalSurvey,
  resolveTarget: resolveWorkerCanonicalAuthoringTarget,
};

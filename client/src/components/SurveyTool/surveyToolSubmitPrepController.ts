import { tr } from '../../utilities/i18n/translate';
import { responseEnvelopeMatchesAudience } from '../../utilities/crypto/responseEnvelopeAudience';
import { hasMeaningfulFieldValue, shouldEncryptResponseFieldForSubmit } from './surveyToolDraftState';
import { normalizeQuestionIdKey } from './surveyToolSignatures';
import type { ResponseFieldState } from './surveyToolAudienceDerivationController';

type SubmitResponseFieldState = ResponseFieldState & {
  encrypted?: boolean;
};

type SubmitPrepSlice = {
  answers?: Record<string, SubmitResponseFieldState>;
  additionalComments?: Record<string, SubmitResponseFieldState>;
  importance?: Record<string, unknown>;
  conviction?: Record<string, unknown>;
};

export interface SubmitPrepDeps {
  isQuestionLockedForResponse: (qid: string) => boolean;
  resolveFieldEncryptionGateId: (field: SubmitResponseFieldState, qid: string, fieldKey: string) => string | null;
  resolveFieldEncryptionAudience: (field: SubmitResponseFieldState, qid: string, fieldKey: string) => string;
  getEffectiveRecipientsForField: (opts: {
    questionId: string;
    fieldKey: string;
    field: SubmitResponseFieldState;
  }) => string[];
}

export interface EncryptionWorkGroup {
  recipients: string[];
  qids: string[];
  slice: {
    answers: Record<string, SubmitResponseFieldState>;
    additionalComments: Record<string, SubmitResponseFieldState>;
    importance: Record<string, unknown>;
    conviction: Record<string, unknown>;
  };
}

export interface EncryptionWorkGroupsResult {
  groups: EncryptionWorkGroup[];
  missingRecipients: string[];
}

export type FieldEncryptionPolicy = { audience: unknown; lit?: unknown };
export type ResolveFieldEncryptionPolicy = (
  field: SubmitResponseFieldState,
  qid: string,
  fieldKey: string,
) => FieldEncryptionPolicy;
const fieldPolicy = (field: SubmitResponseFieldState): FieldEncryptionPolicy => ({
  audience: field.encryptionAudience,
});

type EncryptionBucketKey = 'answers' | 'additionalComments';
type EncryptionFieldKey = 'answer' | 'additional';

type MutableEncryptionWorkGroup = {
  recipients: string[];
  qids: Set<string>;
  slice: EncryptionWorkGroup['slice'];
};

export const buildFieldEncryptionWorkGroups = (
  slice: SubmitPrepSlice | null | undefined,
  changedQids: Set<string>,
  deps: SubmitPrepDeps,
): EncryptionWorkGroupsResult => {
  const groups = new Map<string, MutableEncryptionWorkGroup>();
  const missingRecipients: string[] = [];
  const sourceSlice = slice || {};

  const ensureGroup = (recipients: string[] = []): MutableEncryptionWorkGroup => {
    const normalizedRecipients = Array.isArray(recipients) ? recipients.filter(Boolean) : [];
    const groupKey = normalizedRecipients.length > 0 ? `gate:${JSON.stringify(normalizedRecipients)}` : 'self';
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        recipients: normalizedRecipients,
        qids: new Set(),
        slice: {
          answers: {},
          additionalComments: {},
          importance: {},
          conviction: {},
        },
      });
    }
    return groups.get(groupKey)!;
  };

  Array.from(changedQids || []).forEach((qidRaw) => {
    const qid = normalizeQuestionIdKey(qidRaw);
    if (!qid) return;
    const questionLocked = deps.isQuestionLockedForResponse(qid);
    const applyLock = (
      field: SubmitResponseFieldState | undefined,
      fieldKey: EncryptionFieldKey = 'answer',
    ): SubmitResponseFieldState | undefined => {
      if (!questionLocked || !field || typeof field !== 'object') return field;
      return {
        ...field,
        encrypted: true,
        encryptionAudience: 'gate',
        encryptionGateId: deps.resolveFieldEncryptionGateId(field, qid, fieldKey),
      };
    };

    const fieldSpecs: Array<{
      fieldKey: EncryptionFieldKey;
      bucketKey: EncryptionBucketKey;
      value: SubmitResponseFieldState | undefined;
    }> = [
      { fieldKey: 'answer', bucketKey: 'answers', value: applyLock(sourceSlice.answers?.[qid], 'answer') },
      {
        fieldKey: 'additional',
        bucketKey: 'additionalComments',
        value: applyLock(sourceSlice.additionalComments?.[qid], 'additional'),
      },
    ];

    fieldSpecs.forEach(({ fieldKey, bucketKey, value }) => {
      if (!value || !shouldEncryptResponseFieldForSubmit(value)) return;
      const audience = deps.resolveFieldEncryptionAudience(value, qid, fieldKey);
      const recipients =
        audience === 'gate' ? deps.getEffectiveRecipientsForField({ questionId: qid, fieldKey, field: value }) : [];
      if (audience === 'gate' && (!Array.isArray(recipients) || recipients.length === 0)) {
        missingRecipients.push(`${fieldKey}:${qid}`);
        return;
      }
      const group = ensureGroup(recipients);
      group.qids.add(qid);
      group.slice[bucketKey][qid] = { ...value };
    });
  });

  return {
    groups: Array.from(groups.values()).map((group) => ({
      ...group,
      qids: Array.from(group.qids || []),
    })),
    missingRecipients,
  };
};

// A decrypted baseline keeps the saved envelope. Reuse it only while the value
// and encryption policy are unchanged; edited private fields still need encryption.
export const remaskUnchangedEncryptedFields = <T extends SubmitPrepSlice>(
  slice: T,
  baseline: SubmitPrepSlice | null | undefined,
  changedQids: Set<string>,
  resolvePolicy: ResolveFieldEncryptionPolicy = fieldPolicy,
): T => {
  const next = { ...slice };
  for (const bucket of ['answers', 'additionalComments'] as const) {
    for (const qid of changedQids) {
      const field = slice[bucket]?.[qid];
      const saved = baseline?.[bucket]?.[qid];
      const policy = field ? resolvePolicy(field, qid, bucket === 'answers' ? 'answer' : 'additional') : null;
      if (
        field?.encrypted &&
        saved?.encrypted &&
        saved.encryptedPortion &&
        field.value !== '*' &&
        JSON.stringify(field.value) === JSON.stringify(saved.value) &&
        field.encryptedPortion === saved.encryptedPortion &&
        field.hash === saved.hash &&
        field.encryptionAudience === saved.encryptionAudience &&
        field.encryptionGateId === saved.encryptionGateId &&
        responseEnvelopeMatchesAudience(field.encryptedPortion, policy?.audience, policy?.lit)
      ) {
        next[bucket] = { ...next[bucket], [qid]: { ...field, value: '*' } };
      }
    }
  }
  return next;
};

// A changed policy requires plaintext before fresh encryption can be performed.
export const isLockedAudienceChange = (
  field: SubmitResponseFieldState | null | undefined,
  policy: FieldEncryptionPolicy = field ? fieldPolicy(field) : { audience: null },
): boolean =>
  !!field?.encrypted &&
  field.value === '*' &&
  !!field.encryptedPortion &&
  !responseEnvelopeMatchesAudience(field.encryptedPortion, policy.audience, policy.lit);

export const verifyEncryptionIntegrity = (
  slice: SubmitPrepSlice | null | undefined,
  onlyTheseQids: Set<string> | null = null,
  resolvePolicy: ResolveFieldEncryptionPolicy = fieldPolicy,
): { passed: boolean; failures: string[] } => {
  const failures: string[] = [];
  const stateToCheck = slice || {};
  let verificationPassed = true;

  const limitSet = onlyTheseQids ? new Set(Array.from(onlyTheseQids)) : null;

  const qidsToCheck = new Set([
    ...Object.keys(stateToCheck.answers || {}),
    ...Object.keys(stateToCheck.additionalComments || {}),
  ]);

  for (const qId of qidsToCheck) {
    if (limitSet && !limitSet.has(qId)) continue;
    const answer = stateToCheck.answers ? stateToCheck.answers[qId] : null;
    const additional = stateToCheck.additionalComments ? stateToCheck.additionalComments[qId] : null;

    for (const [field, key] of [
      [answer, 'answer'],
      [additional, 'additional'],
    ] as const) {
      const policy = field ? resolvePolicy(field, qId, key) : null;
      if (
        field?.encrypted &&
        field.encryptedPortion &&
        responseEnvelopeMatchesAudience(field.encryptedPortion, policy?.audience, policy?.lit) === false
      ) {
        failures.push(
          tr('Decrypt and re-encrypt the response for {question} before changing its audience.', { question: qId }),
        );
        verificationPassed = false;
      }
    }

    if (answer && answer.encrypted && answer.value !== '*' && hasMeaningfulFieldValue(answer)) {
      failures.push(
        answer.encryptedPortion
          ? tr('Verification failed: Answer for {question} marked encrypted but is not masked.', { question: qId })
          : tr('Verification failed: Answer for {question} marked encrypted but has no encryptedPortion.', {
              question: qId,
            }),
      );
      verificationPassed = false;
    }
    if (additional && additional.encrypted && additional.value !== '*' && hasMeaningfulFieldValue(additional)) {
      failures.push(
        additional.encryptedPortion
          ? tr('Verification failed: Additional for {question} marked encrypted but is not masked.', { question: qId })
          : tr('Verification failed: Additional for {question} marked encrypted but has no encryptedPortion.', {
              question: qId,
            }),
      );
      verificationPassed = false;
    }
  }

  return {
    passed: verificationPassed,
    failures,
  };
};

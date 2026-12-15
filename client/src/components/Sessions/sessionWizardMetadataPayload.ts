import { normalizeLitMetadataNetwork, normalizeSessionNaming } from '../../utilities/session/sessionMetadata.js';
import { toStr } from '../../utilities/shared/primitives.js';
import { sessionRegistryUtils } from '../../utilities/web3/sessionRegistry.js';
import { tr } from '../../utilities/i18n/translate';
import { QUESTION_IDS_FIELD, QUESTION_IDS_RANDOM } from '@ce-shared/questions/questionId.mjs';
import { resolveSessionWizardAutoFeatureBySessionSlug } from './sessionWizardAiConfig';
import { deepClone } from './sessionWizardCoreUtils';
import { isSecretFieldPath } from './sessionWizardGateUtils';
import { normalizeSessionWizardSlug } from './sessionWizardUrlSupport';
import { withNewSessionInterviewDefaults } from './sessionWizardInterviewValidation';

type UnknownRecord = Record<string, unknown>;
const hasFields = (value: unknown): value is Readonly<UnknownRecord> => value !== null && value !== undefined;
const readOptionalField = (value: unknown, key: string): unknown => (hasFields(value) ? value[key] : undefined);

const isRecord = (value: unknown): value is UnknownRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export const normalizeSessionWizardDefaultFeaturedSbtMetadata = (value: unknown): string[] => {
  let entries: string[] = [];

  if (Array.isArray(value)) {
    entries = value
      .map((entry: unknown) =>
        typeof entry === 'string'
          ? entry
          : readOptionalField(entry, 'address') || readOptionalField(entry, 'sbtAddress'),
      )
      .map((entry) => toStr(entry).trim())
      .filter(Boolean);
  } else if (typeof value === 'string') {
    entries = value
      .split(/[\n,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  const seen = new Set<string>();
  return entries.filter((entry) => {
    const lower = entry.toLowerCase();
    if (seen.has(lower)) return false;
    seen.add(lower);
    return true;
  });
};

export const resolveSessionWizardMetadataPayloadBase = ({
  draft = {},
  sessionId = '',
}: {
  draft?: UnknownRecord | null;
  sessionId?: unknown;
} = {}): UnknownRecord => {
  const metadata = normalizeSessionNaming(
    normalizeLitMetadataNetwork(deepClone(isRecord(draft) ? draft : {})),
  ) as UnknownRecord;

  metadata.sessionName = toStr(metadata.sessionName || '').trim();
  metadata.sessionInfo = toStr(metadata.sessionInfo || '').trim();
  if (!metadata.sessionName) delete metadata.sessionName;
  if (!metadata.sessionInfo) delete metadata.sessionInfo;
  metadata.slug = normalizeSessionWizardSlug(metadata.slug);
  metadata.interviewMode = withNewSessionInterviewDefaults(metadata.interviewMode);

  const resolvedAutoFeature = resolveSessionWizardAutoFeatureBySessionSlug(metadata);
  delete metadata.autoFeatureSBTsWithFeaturedSbtTags;
  if (resolvedAutoFeature !== undefined) {
    metadata.autoFeatureSBTsBySessionSlug = resolvedAutoFeature;
  }

  const formattedSessionId = sessionRegistryUtils.formatSessionId(sessionId);
  const sessionIdHex = sessionRegistryUtils.normalizeSessionIdHex(sessionId);
  metadata.sessionId = formattedSessionId || toStr(sessionId).trim() || '';
  if (sessionIdHex) {
    metadata.sessionIdHex = sessionIdHex;
  } else {
    delete metadata.sessionIdHex;
  }

  delete metadata.sponsoredSbtAddress;
  // A template's own fields: questions are added after creation and files
  // attached again, so none of them is session metadata.
  delete metadata.draftId;
  delete metadata.contextFiles;
  delete metadata.questions;
  // The analysis card's switch is a Session Worker setting, sent with its
  // config; an on-chain session keeps none.
  delete metadata.analysisCardEnabled;
  // So is Context cards: a box ticked, or a template's choice, before the
  // hosting became on-chain is not published.
  delete metadata.contextCardsEnabled;
  // And Manual input.
  delete metadata.manualInputEnabled;
  // And the Google sign-in choice.
  delete metadata.googleSignInEnabled;
  // A draft switched to on-chain hosting must not carry a Session Worker directory choice.
  delete metadata.sessionDirectory;
  // Which kind of ID the session's questions have is chosen as the session is made, and this page only ever
  // makes new ones: its questions get random IDs, whatever a draft or template brought. A Worker-hosted
  // session's choice is its Worker's to keep (buildSessionWizardWorkerConfigPayload asks for it).
  metadata[QUESTION_IDS_FIELD] = QUESTION_IDS_RANDOM;
  if (metadata.defaultFeaturedSBTs != null) {
    metadata.defaultFeaturedSBTs = normalizeSessionWizardDefaultFeaturedSbtMetadata(metadata.defaultFeaturedSBTs);
  }

  return metadata;
};

export const stripSessionWizardMetadataSecretFields = (metadata: UnknownRecord): UnknownRecord => {
  if (!isRecord(metadata)) return metadata;
  if (isRecord(metadata.ai)) {
    delete metadata.ai.providers;
    delete metadata.ai.mode;
    delete metadata.ai.provider;
  }
  if (isRecord(metadata.rpc)) {
    delete metadata.rpc;
  }
  if (isRecord(metadata.arweave)) {
    delete metadata.arweave;
  }
  if (isRecord(metadata.faucet)) {
    delete metadata.faucet.privateKey;
    delete metadata.faucet.encryptedPrivateKey;
  }
  if (isRecord(metadata.encryptedFields)) {
    Object.keys(metadata.encryptedFields).forEach((key) => {
      if (isSecretFieldPath(key.split('.'))) {
        delete (metadata.encryptedFields as UnknownRecord)[key];
      }
    });
  }
  if (isRecord(metadata.encryptedFieldGates)) {
    Object.keys(metadata.encryptedFieldGates).forEach((key) => {
      if (isSecretFieldPath(key.split('.'))) {
        delete (metadata.encryptedFieldGates as UnknownRecord)[key];
      }
    });
  }
  return metadata;
};

export const getSessionWizardMetadataSecretFieldGateKeys = (metadata: unknown): string[] => {
  if (!isRecord(metadata) || !isRecord(metadata.encryptedFieldGates)) return [];
  return Object.keys(metadata.encryptedFieldGates).filter((key) => isSecretFieldPath(key.split('.')));
};

export const buildSessionWizardSecretFieldGateErrorMessage = (keys: unknown): string => {
  const list = Array.isArray(keys) ? keys.map((key) => toStr(key).trim()).filter(Boolean) : [];
  return list.length
    ? tr(
        'Worker secret fields cannot be locked in public metadata: {fields}. Store secrets in the Worker panel instead.',
        { fields: list.join(', ') },
      )
    : tr('Worker secret fields cannot be locked in public metadata. Store secrets in the Worker panel instead.');
};

export const applySessionWizardMetadataUploadGuards = ({
  metadata,
  defaultGateId = '',
  gateSelections = {},
}: {
  metadata: UnknownRecord;
  defaultGateId?: unknown;
  gateSelections?: UnknownRecord | null;
}): UnknownRecord => {
  const next = isRecord(metadata) ? metadata : {};
  const selections = isRecord(gateSelections) ? gateSelections : {};
  const secretFieldGateKeys = getSessionWizardMetadataSecretFieldGateKeys(next);
  if (secretFieldGateKeys.length) {
    throw new Error(buildSessionWizardSecretFieldGateErrorMessage(secretFieldGateKeys));
  }

  stripSessionWizardMetadataSecretFields(next);

  if (isRecord(next.lit)) {
    next.lit.defaultGateId = defaultGateId || next.lit.defaultGateId;
  }

  const existingSpendLimits = isRecord(next.perMemberSpendLimits) ? next.perMemberSpendLimits : {};
  next.perMemberSpendLimits = {
    ...existingSpendLimits,
    ai: readOptionalField(selections.ai, 'perMemberLimit') || existingSpendLimits.ai || '',
    arweave: readOptionalField(selections.arweave, 'perMemberLimit') || existingSpendLimits.arweave || '',
    txGas: readOptionalField(selections.txGas, 'perMemberLimit') || existingSpendLimits.txGas || '',
  };

  return next;
};

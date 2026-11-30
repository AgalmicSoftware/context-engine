import { toStr } from '../../utilities/shared/primitives.js';
import { normalizeWorkerUrl } from '../../utilities/worker/workerUrl.js';
import { normalizeSlug } from './adminPageHelpers';
import { tr } from '../../utilities/i18n/translate';

export type AdminSecretCard = {
  key: string;
  label: string;
  fields: readonly string[];
};

export type AdminSecretPresenceStatus = 'idle' | 'loading' | 'partial' | 'loaded' | 'error';
export type AdminSecretPresenceMap = Record<string, boolean>;
export type AdminSecretDraftMap = Record<string, unknown>;

export type AdminSecretStatusInput = {
  fields: readonly string[];
  secrets?: AdminSecretDraftMap;
  clearedSecretKeys?: { has?: (key: string) => boolean } | null;
  storedSecretPresence?: AdminSecretPresenceMap | null;
  secretPresenceStatus?: AdminSecretPresenceStatus;
  workerSecretsDirty?: boolean;
};

export type AdminSecretCardStatus = {
  label: string;
  iconLocked: boolean;
};

export const ADMIN_SECRET_CARDS: readonly AdminSecretCard[] = Object.freeze([
  { key: 'ai', label: tr('AI'), fields: ['openaiKey', 'anthropicKey', 'openrouterKey'] },
  // i18n-ignore: protocol name
  { key: 'rpc', label: 'RPC', fields: ['customRpcUrl', 'customRpcKey'] },
  // i18n-ignore: network name
  { key: 'arweave', label: 'Arweave', fields: ['arweaveJwk'] },
  { key: 'faucet', label: tr('Faucet'), fields: ['faucetPrivateKey'] },
  // i18n-ignore: network name
  { key: 'lit', label: 'Lit', fields: ['litAccountApiKey', 'litUsageApiKey'] },
]);

export const filterAdminSecretCards = (keys: readonly string[] = []): readonly AdminSecretCard[] => {
  const allowed = new Set(keys);
  return ADMIN_SECRET_CARDS.filter((card) => allowed.has(card.key));
};

export const buildAdminSecretPresenceTargetKey = ({
  slug,
  workerUrl,
}: {
  slug?: unknown;
  workerUrl?: unknown;
} = {}): string => {
  const normalizedSlug = normalizeSlug(slug);
  const normalizedWorkerUrl = normalizeWorkerUrl(workerUrl);
  return normalizedWorkerUrl ? `${normalizedSlug}\n${normalizedWorkerUrl}` : '';
};

const ADMIN_SECRET_FIELD_LABELS: Record<string, string> = Object.freeze({
  openaiKey: tr('OpenAI API key'),
  anthropicKey: tr('Anthropic API key'),
  openrouterKey: tr('OpenRouter API key'),
  customRpcUrl: tr('Custom RPC URL'),
  customRpcKey: tr('Custom RPC key'),
  arweaveJwk: tr('Arweave JWK (JSON)'),
  faucetPrivateKey: tr('Faucet private key'),
  litAccountApiKey: tr('Lit account API key'),
  litUsageApiKey: tr('Lit usage API key'),
});

export const getAdminSecretFieldLabel = (fieldKey: unknown): string => {
  const key = String(fieldKey);
  return ADMIN_SECRET_FIELD_LABELS[key] || key;
};

export const getAdminSecretFieldInputType = (fieldKey: unknown): 'password' | 'text' | 'textarea' => {
  const key = String(fieldKey);
  if (key === 'arweaveJwk') return 'textarea';
  if (key === 'customRpcUrl') return 'text';
  return 'password';
};

export const getAdminSecretFieldRows = (fieldKey: unknown): number | undefined =>
  getAdminSecretFieldInputType(fieldKey) === 'textarea' ? 3 : undefined;

export const buildAdminSecretRemoveTestId = (fieldKey: unknown): string =>
  `ce-admin-secret-remove-${String(fieldKey)
    .replace(/([A-Z])/g, '-$1')
    .toLowerCase()}`;

const fieldHasDraftValue = (secrets: AdminSecretDraftMap | undefined, fieldKey: string): boolean =>
  !!toStr(secrets?.[fieldKey]).trim();

const fieldIsCleared = (clearedSecretKeys: AdminSecretStatusInput['clearedSecretKeys'], fieldKey: string): boolean =>
  !!clearedSecretKeys?.has?.(fieldKey);

const fieldHasStoredPresence = (
  storedSecretPresence: AdminSecretPresenceMap | null | undefined,
  fieldKey: string,
): boolean => storedSecretPresence?.[fieldKey] === true;

const fieldHasPresenceEntry = (
  storedSecretPresence: AdminSecretPresenceMap | null | undefined,
  fieldKey: string,
): boolean => !!storedSecretPresence && Object.prototype.hasOwnProperty.call(storedSecretPresence, fieldKey);

export const normalizeAdminSecretPresence = (value: unknown): AdminSecretPresenceMap => {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const out: AdminSecretPresenceMap = {};
  ADMIN_SECRET_CARDS.forEach((card) => {
    card.fields.forEach((fieldKey) => {
      out[fieldKey] = source[fieldKey] === true;
    });
  });
  return out;
};

const normalizePresencePatchValue = (value: unknown): boolean => {
  if (value === true) return true;
  if (value === false || value == null) return false;
  return !!toStr(value).trim();
};

export const normalizeAdminSecretPresencePatch = (value: unknown): AdminSecretPresenceMap => {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const out: AdminSecretPresenceMap = {};
  ADMIN_SECRET_CARDS.forEach((card) => {
    card.fields.forEach((fieldKey) => {
      if (Object.prototype.hasOwnProperty.call(source, fieldKey)) {
        out[fieldKey] = normalizePresencePatchValue(source[fieldKey]);
      }
    });
  });
  return out;
};

export const getAdminSecretCardStatus = ({
  fields,
  secrets,
  clearedSecretKeys,
  storedSecretPresence,
  secretPresenceStatus = 'idle',
  workerSecretsDirty = false,
}: AdminSecretStatusInput): AdminSecretCardStatus => {
  if (workerSecretsDirty && fields.some((fieldKey) => fieldHasDraftValue(secrets, fieldKey))) {
    return { label: tr('Unsaved draft'), iconLocked: true };
  }
  if (fields.some((fieldKey) => fieldIsCleared(clearedSecretKeys, fieldKey))) {
    return { label: tr('Will clear on save'), iconLocked: true };
  }
  if (secretPresenceStatus === 'loading') return { label: tr('Loading'), iconLocked: false };
  if (secretPresenceStatus === 'loaded') {
    return fields.some((fieldKey) => fieldHasStoredPresence(storedSecretPresence, fieldKey))
      ? { label: tr('Configured'), iconLocked: true }
      : { label: tr('Empty'), iconLocked: false };
  }
  if (secretPresenceStatus === 'partial') {
    if (fields.some((fieldKey) => fieldHasStoredPresence(storedSecretPresence, fieldKey))) {
      return { label: tr('Configured'), iconLocked: true };
    }
    return fields.every(
      (fieldKey) =>
        fieldHasPresenceEntry(storedSecretPresence, fieldKey) &&
        !fieldHasStoredPresence(storedSecretPresence, fieldKey),
    )
      ? { label: tr('Empty'), iconLocked: false }
      : { label: tr('Unknown'), iconLocked: false };
  }
  return { label: tr('Unknown'), iconLocked: false };
};

export const getAdminSecretFieldStatusLabel = ({
  fieldKey,
  secrets,
  clearedSecretKeys,
  storedSecretPresence,
  secretPresenceStatus = 'idle',
  workerSecretsDirty = false,
}: Omit<AdminSecretStatusInput, 'fields'> & { fieldKey: string }): string => {
  if (workerSecretsDirty && fieldHasDraftValue(secrets, fieldKey)) return tr('New value staged');
  if (fieldIsCleared(clearedSecretKeys, fieldKey)) return tr('Will clear on save');
  if (secretPresenceStatus === 'loading') return tr('Checking stored status');
  if (secretPresenceStatus === 'loaded') {
    return fieldHasStoredPresence(storedSecretPresence, fieldKey)
      ? tr('Stored in worker; hidden')
      : tr('No stored value');
  }
  if (secretPresenceStatus === 'partial') {
    if (!fieldHasPresenceEntry(storedSecretPresence, fieldKey)) return tr('Stored status unknown');
    return fieldHasStoredPresence(storedSecretPresence, fieldKey)
      ? tr('Stored in worker; hidden')
      : tr('No stored value');
  }
  if (secretPresenceStatus === 'error') return tr('Unable to verify');
  return tr('Stored status unknown');
};

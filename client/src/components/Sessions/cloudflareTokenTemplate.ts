import { toStr } from '../../utilities/shared/primitives.js';

type CloudflareTokenPermission = {
  key: string;
  type: string;
};

const CLOUDFLARE_API_TOKENS_URL = 'https://dash.cloudflare.com/profile/api-tokens';

export const CLOUDFLARE_TOKEN_TEMPLATE_BASE_PERMISSIONS = Object.freeze([
  { key: 'workers_scripts', type: 'edit' },
  { key: 'workers_kv_storage', type: 'edit' },
]);

export const CLOUDFLARE_TOKEN_TEMPLATE_R2_PERMISSIONS = Object.freeze([{ key: 'workers_r2', type: 'edit' }]);

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;
const CLOUDFLARE_TOKEN_NAME_PREFIX = 'contextEngine-corsSessionWorker-';
const CLOUDFLARE_TOKEN_NAME_MAX_LENGTH = 120;

const formatTokenTimestamp = (date: Date = new Date()): string => {
  const dd = String(date.getDate()).padStart(2, '0');
  const mon = MONTHS[date.getMonth()] || 'UNK';
  const yyyy = date.getFullYear();
  const hours = date.getHours();
  const meridiem = hours >= 12 ? 'PM' : 'AM';
  const hh = String(hours % 12 || 12).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${mon}${dd}-${yyyy}-${hh}${mm}${meridiem}`;
};

const hashTokenNameSlug = (value: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

const compactTokenNameSlug = (slug: string, maxLength: number): string => {
  if (slug.length <= maxLength) return slug;
  const hash = hashTokenNameSlug(slug);
  const visibleLength = Math.max(0, maxLength - hash.length - 1);
  return `${slug.slice(0, visibleLength)}-${hash}`.slice(0, maxLength);
};

export const buildTokenName = (slug?: unknown): string => {
  const safeSlug = toStr(slug).trim() || 'general';
  const timestamp = formatTokenTimestamp();
  // Cloudflare caps user-token names at 120 characters; keep a hash when a valid long session slug must be shortened.
  const maxSlugLength = CLOUDFLARE_TOKEN_NAME_MAX_LENGTH - CLOUDFLARE_TOKEN_NAME_PREFIX.length - timestamp.length - 1;
  const tokenSlug = compactTokenNameSlug(safeSlug, maxSlugLength);
  return `${CLOUDFLARE_TOKEN_NAME_PREFIX}${tokenSlug}-${timestamp}`;
};

export const buildCloudflareTokenTemplatePermissions = ({
  includeR2Storage = false,
}: {
  includeR2Storage?: boolean;
} = {}) => {
  const permissions: CloudflareTokenPermission[] = [...CLOUDFLARE_TOKEN_TEMPLATE_BASE_PERMISSIONS];
  if (includeR2Storage === true) {
    permissions.push(...CLOUDFLARE_TOKEN_TEMPLATE_R2_PERMISSIONS);
  }
  return permissions;
};

export const buildCloudflareTokenTemplateUrl = ({
  slug,
  includeR2Storage = false,
}: {
  slug?: unknown;
  includeR2Storage?: boolean;
} = {}): string => {
  const params = new URLSearchParams();
  params.set(
    'permissionGroupKeys',
    JSON.stringify(
      buildCloudflareTokenTemplatePermissions({
        includeR2Storage,
      }),
    ),
  );
  // Account selection stays operator-controlled in Cloudflare; deploy resolves
  // the one token-visible account and never trusts browser-cached account IDs.
  params.set('accountId', '*');
  params.set('zoneId', 'all');
  params.set('name', buildTokenName(slug));
  return `${CLOUDFLARE_API_TOKENS_URL}?${params.toString()}`;
};

const CLOUDFLARE_ACCOUNT_API_TOKENS_URL = 'https://dash.cloudflare.com/?to=/:account/api-tokens';
const CLOUDFLARE_WORKER_KEY_NAME_PREFIX = 'contextEngine-updateWorker-';

/**
 * Cloudflare's form for an account-owned token that may edit Workers, for an organiser to hand to whoever updates
 * the session's Worker. Only an account-owned token can be limited to chosen Workers, and Cloudflare's link cannot
 * choose them: the organiser picks the Worker on the form.
 */
export const buildCloudflareWorkerKeyTemplateUrl = ({ workerName }: { workerName?: unknown } = {}): string => {
  const timestamp = formatTokenTimestamp();
  const room = CLOUDFLARE_TOKEN_NAME_MAX_LENGTH - CLOUDFLARE_WORKER_KEY_NAME_PREFIX.length - timestamp.length - 1;
  const name = `${CLOUDFLARE_WORKER_KEY_NAME_PREFIX}${compactTokenNameSlug(toStr(workerName).trim() || 'session', room)}-${timestamp}`;
  const permissions = JSON.stringify([{ key: 'workers_scripts', type: 'edit' }]);
  // `:account` is Cloudflare's own placeholder: the dashboard asks which account, so it stays unencoded.
  return `${CLOUDFLARE_ACCOUNT_API_TOKENS_URL}&permissionGroupKeys=${encodeURIComponent(permissions)}&name=${encodeURIComponent(name)}`;
};

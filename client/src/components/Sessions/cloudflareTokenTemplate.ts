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

// The script name of a workers.dev address; empty for a Worker on another host.
export const workerNameOf = (workerUrl: string): string => {
  try {
    const url = new URL(workerUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
    const labels = url.hostname.split('.');
    return labels.length === 4 && labels.slice(2).join('.') === 'workers.dev' ? labels[0] : '';
  } catch {
    return '';
  }
};

// The dashboard takes a name but leaves selection of a specific Worker to its owner.
// Never substitute the account-wide Workers Scripts permission for an individual Worker.
export const buildCloudflareWorkerKeyTemplateUrl = ({
  workerName,
  access,
}: {
  workerName: string;
  access: 'view' | 'edit';
}): string => {
  const prefix = access === 'view' ? 'contextEngine-inspectWorker-' : 'contextEngine-updateWorker-';
  const timestamp = formatTokenTimestamp();
  const room = CLOUDFLARE_TOKEN_NAME_MAX_LENGTH - prefix.length - timestamp.length - 1;
  const name = prefix + compactTokenNameSlug(workerName, room) + '-' + timestamp;
  return CLOUDFLARE_ACCOUNT_API_TOKENS_URL + '&permissionGroupKeys=%5B%5D&name=' + encodeURIComponent(name);
};

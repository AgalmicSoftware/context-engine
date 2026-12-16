import { getChainById } from '../../variables/chains.js';
import { createLogger } from '../../utilities/logging';
import { toStr } from '../../utilities/shared/primitives.js';
import { sessionRegistryUtils } from '../../utilities/web3/sessionRegistry.js';
import { normalizeWorkerUrl as normalizeWorkerAuthUrl } from '../../utilities/worker/workerAuth.js';
import type { ChainIdLike } from '../shellTypes';
import { GROUP_CONVERSATION_MODE_QUERY_VALUE } from '../SurveyTool/sessionVoiceModeQuery';

const log = createLogger('general');

// The participant link must start with a letter or digit.
export const sessionSlugForName = (name: unknown) =>
  toStr(name)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+/, '')
    .slice(0, 48);

export const isSessionWizardArweaveTxId = (value: unknown): boolean => /^[a-z0-9_-]{43}$/i.test(toStr(value).trim());

export const isSessionWizardArweaveGatewayHost = (host: unknown): boolean => {
  const normalized = toStr(host).trim().toLowerCase();
  return normalized.endsWith('arweave.net') || normalized.endsWith('arweave.dev') || normalized.endsWith('arweave.app');
};

export const extractSessionWizardArweaveTxId = (raw: unknown): string => {
  const value = toStr(raw).trim();
  if (!value) return '';
  if (value.startsWith('ar://')) {
    const txId = value.slice(5).trim();
    return isSessionWizardArweaveTxId(txId) ? txId : '';
  }
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    const segments = parsed.pathname.split('/').filter(Boolean);
    const candidate = segments[segments.length - 1] || '';
    if (isSessionWizardArweaveGatewayHost(host) && isSessionWizardArweaveTxId(candidate)) {
      return candidate;
    }
  } catch (error) {
    log.warn('SessionWizard: fallback', error);
  }
  return isSessionWizardArweaveTxId(value) ? value : '';
};

export const parseSessionWizardArweaveTxId = (raw: unknown): string => extractSessionWizardArweaveTxId(raw);

export const normalizeSessionWizardArweaveUri = (raw: unknown): string => {
  const value = toStr(raw).trim();
  if (!value) return '';
  if (value.startsWith('ar://')) return value;
  const txId = extractSessionWizardArweaveTxId(value);
  if (txId) return `ar://${txId}`;
  return value;
};

export const getSessionWizardExplorerBaseUrl = (chainId: ChainIdLike): string => {
  const chain = getChainById(Number(chainId || 0));
  return toStr(chain?.blockExplorers?.default?.url).trim();
};

export const normalizeSessionWizardSlug = (slug: unknown): string => sessionRegistryUtils.normalizeSlug(slug);

export const normalizeSessionWizardWorkerUrl = (url: unknown): string => normalizeWorkerAuthUrl(toStr(url).trim());

const resolveBrowserOrigin = (): string =>
  typeof window !== 'undefined' && window.location ? toStr(window.location.origin).trim() : '';

export const normalizeShareableWorkerOrigin = (value: unknown): string => {
  try {
    const parsed = new URL(toStr(value).trim());
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return '';
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return '';
    return parsed.origin;
  } catch {
    return '';
  }
};

export const buildSessionWizardSessionUrl = ({
  slug,
  origin,
  workerOrigin,
}: {
  slug?: unknown;
  origin?: string;
  workerOrigin?: unknown;
}): string => {
  const normalizedSlug = normalizeSessionWizardSlug(slug);
  if (!normalizedSlug) return '';
  const base = toStr(origin).trim() || resolveBrowserOrigin();
  const params = new URLSearchParams();
  const normalizedWorkerOrigin = normalizeShareableWorkerOrigin(workerOrigin);
  if (normalizedWorkerOrigin) params.set('worker', normalizedWorkerOrigin);
  const query = params.toString();
  return `${base}/session/${encodeURIComponent(normalizedSlug)}${query ? `?${query}` : ''}`;
};

/**
 * A session link, keeping any Worker pin, with ?mode=groupRecording: it opens
 * the Group Conversation recorder, which records only once Record is pressed.
 */
export const buildGroupRecorderLink = (sessionUrl: string): string => {
  const [base, query = ''] = toStr(sessionUrl).split('#')[0].split('?');
  if (!base) return '';
  const params = new URLSearchParams(query);
  params.set('mode', GROUP_CONVERSATION_MODE_QUERY_VALUE);
  return `${base}?${params}`;
};

export const buildSessionWizardAdminUrl = ({
  sessionId,
  sessionSlug,
  chainId,
  origin,
  workerOrigin,
}: {
  sessionId?: unknown;
  sessionSlug?: unknown;
  chainId?: unknown;
  origin?: string;
  workerOrigin?: unknown;
}): string => {
  const params = new URLSearchParams();
  if (sessionId) params.set('sessionId', String(sessionId));
  const normalizedSessionSlug = normalizeSessionWizardSlug(sessionSlug);
  if (normalizedSessionSlug) params.set('sessionSlug', normalizedSessionSlug);
  if (chainId) params.set('chainId', String(chainId));
  const normalizedWorkerOrigin = normalizeShareableWorkerOrigin(workerOrigin);
  if (normalizedWorkerOrigin) params.set('worker', normalizedWorkerOrigin);
  const base = toStr(origin).trim() || resolveBrowserOrigin();
  const query = params.toString();
  return `${base}/admin${query ? `?${query}` : ''}`;
};

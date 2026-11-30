import { PUBLIC_REPO_URL } from '../../variables/publicRepoMetadata.js';
import { tr } from '../i18n/translate';

const CLOUDFLARE_NATIVE_DEPLOY_PACKAGE_PATH = 'deploy/cloudflare/session-worker';
export const CLOUDFLARE_NATIVE_DEPLOY_ORIGIN = 'https://deploy.workers.cloudflare.com/';

const FULL_GIT_COMMIT_RE = /^[a-f0-9]{40}$/i;

export const normalizeCloudflareNativeDeployCommit = (value: unknown): string => {
  const commit = String(value ?? '')
    .trim()
    .toLowerCase();
  return FULL_GIT_COMMIT_RE.test(commit) ? commit : '';
};

export const buildCloudflareNativeDeployUrl = ({
  commit,
  repositoryUrl = PUBLIC_REPO_URL,
}: {
  commit?: unknown;
  repositoryUrl?: string;
} = {}): string => {
  const immutableCommit = normalizeCloudflareNativeDeployCommit(commit);
  const normalizedRepositoryUrl = String(repositoryUrl || '')
    .trim()
    .replace(/\/+$/, '');
  if (!immutableCommit || !/^https:\/\/github\.com\//i.test(normalizedRepositoryUrl)) return '';

  const sourceUrl = `${normalizedRepositoryUrl}/tree/${immutableCommit}/${CLOUDFLARE_NATIVE_DEPLOY_PACKAGE_PATH}`;
  const deployUrl = new URL(CLOUDFLARE_NATIVE_DEPLOY_ORIGIN);
  deployUrl.searchParams.set('url', sourceUrl);
  return deployUrl.toString();
};

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');

type FillRandomBytes = (bytes: Uint8Array) => Uint8Array;

const fillWithWebCrypto: FillRandomBytes = (bytes) => {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error(tr('Secure browser randomness is unavailable. Do not continue this deployment.'));
  }
  return cryptoApi.getRandomValues(bytes);
};

export const createCloudflareNativeSetupSecrets = (
  fillRandomBytes: FillRandomBytes = fillWithWebCrypto,
  operatorRecoveryKey: string | null = null,
  includeAgentRoot = false,
): { tokenHmacSecret: string; storageEnvelopeKek: string; agentManagedRootSecret?: string } => {
  if (operatorRecoveryKey !== null && !/^[a-f0-9]{64}$/i.test(operatorRecoveryKey.trim()))
    throw new Error(tr('Use exactly 64 hex characters for your recovery key.'));
  const first = bytesToHex(fillRandomBytes(new Uint8Array(32)));
  const second = operatorRecoveryKey?.trim().toLowerCase() ?? bytesToHex(fillRandomBytes(new Uint8Array(32)));
  if (!/^[a-f0-9]{64}$/.test(first) || !/^[a-f0-9]{64}$/i.test(second) || first === second) {
    throw new Error(tr('Secure setup-secret generation failed. Do not continue this deployment.'));
  }
  const agentRoot = includeAgentRoot ? bytesToHex(fillRandomBytes(new Uint8Array(32))) : '';
  if (includeAgentRoot && (!/^[a-f0-9]{64}$/.test(agentRoot) || agentRoot === first || agentRoot === second)) {
    throw new Error(tr('Secure agent signing-secret generation failed. Do not continue this deployment.'));
  }
  return {
    ...(includeAgentRoot ? { agentManagedRootSecret: agentRoot } : {}),
    tokenHmacSecret: first,
    storageEnvelopeKek: second,
  };
};

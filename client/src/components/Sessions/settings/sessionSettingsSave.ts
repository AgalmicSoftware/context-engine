import { adminSessionRegistryPorts } from '../../../domains/sessions/registry/sessionRegistryAdminPorts';
import { buildSignedAdminActionAuth } from '../../../utilities/worker/workerAuth';
import { postSignedAdminWorkerRequest } from '../../../utilities/worker/signedAdminWorkerRequest';
import { forgetHeldToken, heldSessionToken } from '../../../utilities/worker/workerAuthTokenCache';
import { fetchWorkerCanonicalSessionBootstrap } from '../../../utilities/session/sessionWorkerDiscovery';
import { asRecord, text } from '../setup/setupSectionTypes';
import {
  buildOnChainSessionMetadata,
  buildRegistryWorkerSync,
  describeChain,
  readRegistryFacts,
} from './sessionSettingsChain';
import { readSigningWallet } from './sessionSettingsWallet';
import { tr } from '../../../utilities/i18n/translate';

type Config = Record<string, unknown>;

type SaveSessionSettingsInput = {
  workerOrigin: string;
  sessionSlug: string;
  /** The Worker-canonical session ID the admin signature is bound to ('' for an on-chain session). */
  sessionIdHex: string;
  /** Changed fields for set-config, which replaces limits whole when the patch carries them. */
  patch: Record<string, unknown>;
  /** Limits to merge key by key through set-limits, such as the AI daily limit. */
  limits?: Record<string, unknown>;
  account: string;
  provider?: unknown;
  chainId: number;
  /** The authority the signature names; an on-chain session's Worker checks the registry admin. */
  sessionAuthorityMode?: string;
  fetchImpl?: typeof fetch;
};

const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message) || fallback;

// Signed POSTs to /admin/set-config, then /admin/set-limits, each retried
// only for the Worker's nonce races (postSignedAdminWorkerRequest). Resolves
// to '' when all is saved, or to why the limits weren't when the patch was.
// The Worker's own copy of a Worker-hosted session's settings. A private session sends its members and admins the
// whole config only with the sign-in this tab holds, and anyone else its shell.
export const fetchSessionSettingsBootstrap = ({
  sessionSlug,
  workerOrigin,
  fetchImpl,
}: {
  sessionSlug: string;
  workerOrigin: string;
  fetchImpl?: typeof fetch;
}) =>
  fetchWorkerCanonicalSessionBootstrap({
    sessionSlug,
    workerQueryValue: workerOrigin,
    memberToken: heldSessionToken,
    onRejectedToken: forgetHeldToken,
    ...(fetchImpl ? { fetchImpl } : {}),
  });

export const saveSessionSettings = async ({
  workerOrigin,
  sessionSlug,
  sessionIdHex,
  patch,
  limits,
  account,
  provider,
  chainId,
  sessionAuthorityMode = 'worker_canonical',
  fetchImpl,
}: SaveSessionSettingsInput): Promise<string> => {
  const post = (action: 'set-config' | 'set-limits', body: Record<string, unknown>) =>
    postSignedAdminWorkerRequest({
      action,
      path: `/admin/${action}`,
      workerUrl: workerOrigin,
      body: { sessionSlug, ...body },
      ...(fetchImpl ? { fetchImpl } : {}),
      signAdminAction: ({ action: signedAction, body: signedBody, workerUrl }) =>
        buildSignedAdminActionAuth({
          action: signedAction,
          slug: sessionSlug,
          sessionId: sessionIdHex || undefined,
          sessionAuthorityMode,
          body: signedBody,
          workerUrl,
          context: { account, chainId, providerLike: typeof provider === 'string' ? provider : undefined },
        }),
    });
  const sendsConfig = Object.keys(patch).length > 0;
  if (sendsConfig) await post('set-config', { config: patch });
  if (!limits) return '';
  try {
    await post('set-limits', { limits });
    return '';
  } catch (error) {
    if (!sendsConfig) throw error;
    return messageOf(error, tr('Saving it failed.'));
  }
};

export const ON_CHAIN_SAVE_STEPS = Object.freeze(['wallet', 'upload', 'registry', 'cache', 'worker'] as const);
export type OnChainSaveStep = (typeof ON_CHAIN_SAVE_STEPS)[number];
export type OnChainSaveStepState = 'running' | 'done' | 'failed' | 'skipped';

type SaveOnChainInput = {
  /** The session's config as loaded from the registry, with its __registry record. */
  before: Config;
  /** buildSessionSettingsSave's result for an on-chain session. */
  after: Config;
  patch: Config;
  sessionSlug: string;
  account: string;
  provider?: unknown;
  /** The session's Worker, or '' when it has none. */
  workerOrigin: string;
  /** The session's authority mode, for the Worker signature. */
  authorityMode: string;
  onStep: (step: OnChainSaveStep, state: OnChainSaveStepState, detail?: string) => void;
};

/** One signed set-config that brings an on-chain session's Worker up to date. */
export type OnChainWorkerSync = Omit<SaveSessionSettingsInput, 'sessionIdHex' | 'fetchImpl'>;

/** Sends the kept sync again, after a failed one; nothing is uploaded again. */
export const syncOnChainSessionWorker = (sync: OnChainWorkerSync) => saveSessionSettings({ ...sync, sessionIdHex: '' });

export type OnChainSaveResult = {
  txHash: string;
  /** The config as the registry now serves it, also written to this browser's registry cache. */
  nextConfig: Config;
  /** '' when the Worker synced or the session has none. */
  workerError: string;
  /** The Worker sync, kept so a failed one can be retried; null without a Worker. */
  workerSync: OnChainWorkerSync | null;
};

// The /admin metadata save, restored: check the signing wallet, upload the
// new metadata, point the SessionRegistry at it from the admin's wallet
// (keeping the encrypted metadata URI), update this browser's registry cache,
// then sync the session's Worker. Cache and Worker failures are reported on
// their own: the on-chain update still stands.
export const saveOnChainSessionSettings = async ({
  before,
  after,
  patch,
  sessionSlug,
  account,
  provider,
  workerOrigin,
  authorityMode,
  onStep,
}: SaveOnChainInput): Promise<OnChainSaveResult> => {
  const facts = readRegistryFacts(before);
  // Built first, so a field that can't be saved stops the save before anything is sent.
  const metadata = buildOnChainSessionMetadata(after);
  const step = async <T>(name: OnChainSaveStep, run: () => Promise<T>): Promise<T> => {
    onStep(name, 'running');
    try {
      const result = await run();
      onStep(name, 'done');
      return result;
    } catch (error) {
      onStep(name, 'failed', messageOf(error, tr('It failed.')));
      throw error;
    }
  };

  // Checked before the paid upload: the registry write refuses another
  // account or network, but only after the upload is spent.
  await step('wallet', async () => {
    const wallet = await readSigningWallet(provider);
    if (wallet.address.toLowerCase() !== facts.adminAddress.toLowerCase()) {
      throw new Error(
        wallet.address
          ? tr('The wallet is on {wallet}. Switch it to the registry admin, {admin}.', {
              wallet: wallet.address,
              admin: facts.adminAddress,
            })
          : tr('Connect the registry admin wallet, {admin}.', { admin: facts.adminAddress }),
      );
    }
    if (wallet.chainId !== facts.registryChainId) {
      throw new Error(
        tr('Switch the wallet to {target}; it is on {current}.', {
          target: describeChain(facts.registryChainId),
          current: describeChain(wallet.chainId),
        }),
      );
    }
  });
  const upload = await step('upload', async () => {
    const uploaded = await adminSessionRegistryPorts.writes.uploadSessionMetadata(metadata, {
      sessionConfig: before,
      sessionSlug,
      context: { account, providerLike: provider, chainId: facts.registryChainId },
      ...(workerOrigin ? { workerUrl: workerOrigin } : {}),
    });
    if (!text(uploaded?.metadataUri).trim()) throw new Error(tr('The upload returned no metadata URI.'));
    return uploaded;
  });
  const metadataURI = text(upload.metadataUri).trim();
  const tx = await step('registry', () =>
    adminSessionRegistryPorts.writes.updateSessionMetadataOnChain({
      providerLike: provider,
      chainId: facts.registryChainId,
      slug: sessionSlug,
      metadataURI,
      encryptedMetadataURI: facts.encryptedMetadataURI,
    }),
  );

  // The registry record now names the new document; keep it with the record,
  // so a later refresh of the cached entry doesn't bring back the old one.
  const nextConfig: Config = {
    ...after,
    __registry: {
      ...asRecord(before.__registry),
      metadataURI,
      encryptedMetadataURI: facts.encryptedMetadataURI,
      metadata,
      metadataLoadState: 'loaded',
      metadataDefaultedContractKeys: [],
    },
  };
  await step('cache', async () =>
    adminSessionRegistryPorts.reads.upsertSessionRegistryCache({ config: nextConfig }),
  ).catch(() => undefined);

  let workerError = '';
  const workerSync: OnChainWorkerSync | null = workerOrigin
    ? {
        workerOrigin,
        sessionSlug,
        sessionAuthorityMode: authorityMode,
        patch: buildRegistryWorkerSync({ nextConfig, patch, metadata, account }),
        account,
        provider,
        chainId: facts.chainId || facts.registryChainId || 1,
      }
    : null;
  if (!workerSync) {
    onStep('worker', 'skipped', tr('This session has no Session Worker.'));
  } else {
    await step('worker', () => syncOnChainSessionWorker(workerSync)).catch((error) => {
      workerError = messageOf(error, tr('The Session Worker sync failed.'));
    });
  }
  return { txHash: text(tx?.txHash).trim(), nextConfig, workerError, workerSync };
};

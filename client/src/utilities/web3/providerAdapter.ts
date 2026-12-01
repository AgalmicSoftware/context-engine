import { getReadProviderForChain, getReadProviderForGroup } from './rpcProviders.js';
import { agentLinkProvider, isAgentLinkProvider } from '../session/agentLinkAccount';

import type { providers } from 'ethers';
import type { InjectedProviderWindow } from './contractScripts.types.js';
import { tr } from '../i18n/translate';

type AdapterWindow = InjectedProviderWindow & {
  ethereum?: providers.ExternalProvider;
  web3authProvider?: unknown;
  __passkeyEoaProvider?: unknown;
};
type AdapterFieldCarrier = {
  message?: unknown;
  reason?: unknown;
  __CE_RPC_META?: unknown;
  sessionAccessStatus?: unknown;
  sessionRpcSource?: unknown;
};
const hasAdapterFields = (value: unknown): value is AdapterFieldCarrier => value != null;
const readAdapterField = (value: unknown, key: keyof AdapterFieldCarrier): unknown =>
  hasAdapterFields(value) ? value[key] : undefined;

type ProviderSource =
  'configured-read' | 'session-sponsored' | 'injected-wallet' | 'passkey-eoa' | 'web3auth' | 'agent-link';

type AdapterResult<T = unknown> = {
  ok: boolean;
  provider?: T;
  source?: ProviderSource;
  error?: string;
  recoverable?: boolean;
  status?: string;
};

type ResolveReadProviderOptions<TRead = unknown, TInjected = unknown> = {
  chainId?: unknown;
  groupKeyOrCfg?: unknown;
  purpose?: string;
  readOptions?: Record<string, unknown> | null;
  allowInjectedReadFallback?: boolean;
  injectedProvider?: TInjected;
  readProviderFactory?: (options: ResolveReadProviderOptions<TRead, TInjected>) => TRead;
};

type ResolveSignerProviderOptions = {
  providerName?: string;
  requireAccount?: boolean;
  allowInjectedSignerFallback?: boolean;
  injectedProvider?: unknown;
  web3AuthProvider?: unknown;
  passkeyProviderFactory?: () => unknown;
};

type AdapterSuccess<T, Source extends ProviderSource> = {
  ok: true;
  provider: T;
  source: Source;
  error?: undefined;
  recoverable?: boolean;
  status?: string;
};
type AdapterFailure = {
  ok: false;
  provider?: undefined;
  source?: undefined;
  error: string;
  recoverable: boolean;
  status: string;
};
type InjectedResult<T> = AdapterSuccess<T | providers.ExternalProvider, 'injected-wallet'> | AdapterFailure;
type ReadResult<TRead, TInjected> =
  | AdapterSuccess<TRead | ReturnType<typeof getReadProviderForChain>, 'configured-read' | 'session-sponsored'>
  | InjectedResult<TInjected>;

const getWindowLike = (): AdapterWindow | null => (typeof window !== 'undefined' ? (window as AdapterWindow) : null);

const normalizeProviderName = (providerName: unknown): string =>
  String(providerName || '')
    .trim()
    .toLowerCase();

const errorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  const record = error;
  return String(
    readAdapterField(record, 'message') ||
      readAdapterField(record, 'reason') ||
      error ||
      tr('Wallet provider request failed.'),
  );
};

const getInjectedProvider = <T>(injectedProvider?: T): T | providers.ExternalProvider | null => {
  if (injectedProvider) return injectedProvider;
  const win = getWindowLike();
  return win?.ethereum || null;
};

const getWeb3AuthProvider = (web3AuthProvider?: unknown): unknown => {
  if (web3AuthProvider) return web3AuthProvider;
  const win = getWindowLike();
  return win?.web3authProvider || null;
};

const createPasskeyProvider = (factory?: () => unknown): unknown => {
  if (typeof factory === 'function') return factory();
  const win = getWindowLike();
  if (win?.__passkeyEoaProvider) return win.__passkeyEoaProvider;

  // Keep the dependency lazy so read-only adapter imports do not eagerly load wallet code.

  const wallet: typeof import('../../wallet/passkeyWallet.js') = require('../../wallet/passkeyWallet.js');
  if (wallet && typeof wallet.createPasskeyEip1193Provider === 'function') {
    return wallet.createPasskeyEip1193Provider();
  }
  return null;
};

const classifyReadSource = (provider: unknown): 'configured-read' | 'session-sponsored' => {
  const meta = readAdapterField(provider, '__CE_RPC_META') || {};
  if (readAdapterField(meta, 'sessionAccessStatus') || readAdapterField(meta, 'sessionRpcSource'))
    return 'session-sponsored';
  return 'configured-read';
};

export const resolveInjectedProvider = <T = unknown>(injectedProvider?: T): InjectedResult<T> => {
  const provider = getInjectedProvider(injectedProvider);
  if (!provider) {
    return {
      ok: false,
      error: tr('Connected wallet provider not found or invalid (window.ethereum missing).'),
      recoverable: true,
      status: 'missing-provider',
    };
  }
  return {
    ok: true,
    provider,
    source: 'injected-wallet',
  };
};

export const resolveReadProvider = <TRead = unknown, TInjected = unknown>(
  options: ResolveReadProviderOptions<TRead, TInjected> = {},
): ReadResult<TRead, TInjected> => {
  try {
    const provider =
      typeof options.readProviderFactory === 'function'
        ? options.readProviderFactory(options)
        : options.groupKeyOrCfg !== undefined
          ? getReadProviderForGroup(options.groupKeyOrCfg, options.readOptions || null)
          : getReadProviderForChain(options.chainId);

    return {
      ok: true,
      provider,
      source: classifyReadSource(provider),
    };
  } catch (error) {
    if (options.allowInjectedReadFallback) {
      const injected = resolveInjectedProvider(options.injectedProvider);
      if (injected.ok) return injected;
    }
    return {
      ok: false,
      error: errorMessage(error),
      recoverable: true,
      status: 'read-provider-unavailable',
    };
  }
};

export const resolveSignerProvider = (options: ResolveSignerProviderOptions = {}): AdapterResult => {
  const providerName = normalizeProviderName(options.providerName);

  if (providerName === 'passkey_eoa' || providerName === 'passkey-eoa') {
    const provider = createPasskeyProvider(options.passkeyProviderFactory);
    if (!provider) {
      return {
        ok: false,
        error: tr('Passkey wallet provider is not available. Unlock your wallet first.'),
        recoverable: true,
        status: 'missing-provider',
      };
    }
    return { ok: true, provider, source: 'passkey-eoa' };
  }

  // Signed in to an agent's account without its key: an address for the page's hosted paths, and no signing.
  if (isAgentLinkProvider(providerName)) {
    return { ok: true, provider: agentLinkProvider, source: 'agent-link' };
  }

  if (providerName === 'web3auth') {
    const provider = getWeb3AuthProvider(options.web3AuthProvider);
    if (!provider) {
      return {
        ok: false,
        error: tr('Selected wallet provider is not available. Log in or reconnect your wallet first.'),
        recoverable: true,
        status: 'missing-provider',
      };
    }
    return { ok: true, provider, source: 'web3auth' };
  }

  if (providerName === 'wagmi' || providerName === 'injected' || providerName === 'injected-wallet') {
    return resolveInjectedProvider(options.injectedProvider);
  }

  if (providerName === 'none') {
    return {
      ok: false,
      error: tr('Read-only provider is not allowed for transactions. Connect a wallet first.'),
      recoverable: true,
      status: 'read-only-provider',
    };
  }

  if (options.allowInjectedSignerFallback && !providerName) {
    return resolveInjectedProvider(options.injectedProvider);
  }

  return {
    ok: false,
    // i18n-ignore: sign-in: wallet provider resolution, template left as is
    error: `Could not determine provider for "${options.providerName || ''}".`,
    recoverable: true,
    status: 'unknown-provider',
  };
};

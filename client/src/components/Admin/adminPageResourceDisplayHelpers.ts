import { toStr } from '../../utilities/shared/primitives.js';
import { displayNumber, tr, trPlural } from '../../utilities/i18n/translate';

export type AdminResourceDisplayState = {
  address: string;
  display: string;
  meta: string;
  loading: boolean;
  manualRefreshAvailable?: boolean;
  supportsFreshAuthority?: boolean;
};

type ShortAddressFormatter = (address: unknown) => string;
type ArweaveBalanceFormatter = (winston: unknown, precision?: number) => string;
type EtherFormatter<TValue> = (value: TValue) => string;
type PreviewFormatter = (value: unknown, limit?: unknown) => string;

const LIT_CHIPOTLE_NOT_CONFIGURED_META = tr(
  'Enter a Lit account API key or Lit usage API key above, or save Lit Chipotle config to the worker, then refresh status.',
);

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const parseResourceDisplayAmount = (display: unknown): number | null => {
  const match = toStr(display)
    .trim()
    .match(/^([0-9]+(?:\.[0-9]+)?)\s+(AR|ETH)$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  return Number.isFinite(amount) ? amount : null;
};

export const shouldShowInlineResourceSummary = (resource: Partial<AdminResourceDisplayState> = {}): boolean => {
  if (resource?.manualRefreshAvailable === true) return true;
  const display = toStr(resource?.display).trim();
  if (!display) return false;
  // The builders below write these labels through tr(), so they are compared the same way.
  if (resource?.loading || display === tr('Loading...')) return true;
  if ([tr('Invalid JWK'), tr('Invalid key'), tr('Unable to load balance'), tr('RPC unavailable')].includes(display))
    return true;
  const amount = parseResourceDisplayAmount(display);
  return amount != null && amount > 0;
};

export const buildAdminArweaveEmptyResource = (): AdminResourceDisplayState => ({
  address: '',
  display: tr('No JWK entered'),
  meta: tr('Enter a JWK above to read the public wallet balance.'),
  loading: false,
});

export const buildAdminArweaveInvalidResource = (): AdminResourceDisplayState => ({
  address: '',
  display: tr('Invalid JWK'),
  meta: tr('The wallet JSON could not be parsed.'),
  loading: false,
});

export const buildAdminArweaveLoadingResource = (): AdminResourceDisplayState => ({
  address: '',
  display: tr('Loading...'),
  meta: tr('Resolving wallet address and balance…'),
  loading: true,
});

export const buildAdminArweaveBalanceResource = ({
  address,
  winston,
  formatWinstonToAr,
  shortAddress,
}: {
  address?: unknown;
  winston?: unknown;
  formatWinstonToAr: ArweaveBalanceFormatter;
  shortAddress: ShortAddressFormatter;
}): AdminResourceDisplayState => {
  const normalizedAddress = toStr(address);
  return {
    address: normalizedAddress,
    display: `${formatWinstonToAr(winston, 6)} AR`,
    meta: shortAddress(normalizedAddress),
    loading: false,
  };
};

export const buildAdminArweaveErrorResource = ({
  address,
  shortAddress,
}: {
  address?: unknown;
  shortAddress: ShortAddressFormatter;
}): AdminResourceDisplayState => {
  const normalizedAddress = toStr(address);
  return {
    address: normalizedAddress,
    display: normalizedAddress ? tr('Unable to load balance') : tr('Invalid JWK'),
    meta: normalizedAddress
      ? shortAddress(normalizedAddress)
      : tr('The wallet JSON is missing required Arweave key fields.'),
    loading: false,
  };
};

export const buildAdminFaucetEmptyResource = (): AdminResourceDisplayState => ({
  address: '',
  display: tr('No faucet key entered'),
  meta: tr('Enter a faucet private key above to read the wallet balance.'),
  loading: false,
});

export const buildAdminFaucetInvalidResource = (): AdminResourceDisplayState => ({
  address: '',
  display: tr('Invalid key'),
  meta: tr('The private key could not be parsed.'),
  loading: false,
});

export const buildAdminFaucetRpcUnavailableResource = ({
  address,
  shortAddress,
}: {
  address?: unknown;
  shortAddress: ShortAddressFormatter;
}): AdminResourceDisplayState => {
  const normalizedAddress = toStr(address);
  return {
    address: normalizedAddress,
    display: tr('RPC unavailable'),
    meta: shortAddress(normalizedAddress),
    loading: false,
  };
};

export const buildAdminFaucetLoadingResource = ({
  address,
  sessionChainLabel,
  shortAddress,
}: {
  address?: unknown;
  sessionChainLabel?: unknown;
  shortAddress: ShortAddressFormatter;
}): AdminResourceDisplayState => {
  const normalizedAddress = toStr(address);
  const normalizedSessionChainLabel = toStr(sessionChainLabel);
  return {
    address: normalizedAddress,
    display: tr('Loading...'),
    meta: normalizedSessionChainLabel
      ? tr('Reading {chain}', { chain: normalizedSessionChainLabel })
      : shortAddress(normalizedAddress),
    loading: true,
  };
};

export const buildAdminFaucetBalanceResource = <TInput extends { balanceWei?: unknown }>({
  address,
  balanceWei,
  sessionChainLabel,
  formatEther,
  shortAddress,
}: TInput & {
  address?: unknown;
  sessionChainLabel?: unknown;
  formatEther: EtherFormatter<TInput['balanceWei']>;
  shortAddress: ShortAddressFormatter;
}): AdminResourceDisplayState => {
  const normalizedAddress = toStr(address);
  const normalizedSessionChainLabel = toStr(sessionChainLabel);
  const meta = normalizedSessionChainLabel
    ? `${shortAddress(normalizedAddress)} • ${normalizedSessionChainLabel}`
    : shortAddress(normalizedAddress);
  return {
    address: normalizedAddress,
    display: `${displayNumber(Number(formatEther(balanceWei)), 4)} ETH`,
    meta,
    loading: false,
  };
};

export const buildAdminFaucetErrorResource = ({
  address,
  shortAddress,
}: {
  address?: unknown;
  shortAddress: ShortAddressFormatter;
}): AdminResourceDisplayState => {
  const normalizedAddress = toStr(address);
  return {
    address: normalizedAddress,
    display: tr('Unable to load balance'),
    meta: shortAddress(normalizedAddress),
    loading: false,
  };
};

export const buildAdminLitNotConfiguredResource = (): AdminResourceDisplayState => ({
  address: '',
  display: tr('Lit Chipotle not configured'),
  meta: LIT_CHIPOTLE_NOT_CONFIGURED_META,
  loading: false,
  manualRefreshAvailable: false,
});

export const buildAdminLitUnavailableResource = ({
  useChipotlePath,
}: {
  useChipotlePath?: unknown;
} = {}): AdminResourceDisplayState =>
  useChipotlePath
    ? {
        address: '',
        display: tr('Worker unavailable'),
        meta: tr('Resolve the worker URL to read Lit Chipotle status.'),
        loading: false,
        manualRefreshAvailable: false,
      }
    : buildAdminLitNotConfiguredResource();

export const buildAdminLitStatusNotLoadedResource = ({
  hasAccountApiKey,
  hasUsageApiKey,
  configuredLitApiBase,
  configuredLitGroupId,
  configuredLitPkpId,
  configuredLitActionCid,
  formatPreviewValue,
}: {
  hasAccountApiKey?: unknown;
  hasUsageApiKey?: unknown;
  configuredLitApiBase?: unknown;
  configuredLitGroupId?: unknown;
  configuredLitPkpId?: unknown;
  configuredLitActionCid?: unknown;
  formatPreviewValue: PreviewFormatter;
}): AdminResourceDisplayState => {
  const accountKeyPresent = !!hasAccountApiKey;
  const usageKeyPresent = !!hasUsageApiKey;
  const apiBase = toStr(configuredLitApiBase).trim();
  const groupId = toStr(configuredLitGroupId).trim();
  const pkpId = toStr(configuredLitPkpId).trim();
  const actionCid = toStr(configuredLitActionCid).trim();
  return {
    address: '',
    display: tr('Status not loaded'),
    meta: [
      accountKeyPresent ? tr('Unsaved account key') : '',
      usageKeyPresent ? tr('Unsaved usage key') : '',
      !accountKeyPresent && !usageKeyPresent ? tr('Saved worker config') : '',
      apiBase ? formatPreviewValue(apiBase.replace(/^https?:\/\//, ''), 28) : '',
      groupId ? tr('group {groupId}', { groupId: formatPreviewValue(groupId, 20) }) : '',
      pkpId ? tr('PKP configured') : '',
      actionCid ? tr('Action configured') : '',
      tr('Click refresh to query the worker for Lit Chipotle status.'),
    ]
      .filter(Boolean)
      .join(' • '),
    loading: false,
    manualRefreshAvailable: true,
  };
};

export const buildAdminLitLoadingResource = ({
  configuredLitGroupId,
  formatPreviewValue,
}: {
  configuredLitGroupId?: unknown;
  formatPreviewValue: PreviewFormatter;
}): AdminResourceDisplayState => {
  const groupId = toStr(configuredLitGroupId).trim();
  return {
    address: '',
    display: tr('Loading...'),
    meta: groupId
      ? tr('Checking group {groupId}', { groupId: formatPreviewValue(groupId, 20) })
      : tr('Checking Lit Chipotle worker status'),
    loading: true,
    manualRefreshAvailable: true,
  };
};

export const buildAdminLitStatusResource = ({
  ready,
  needsFreshAuthority,
  supportsFreshAuthority,
  warnings,
  groupSummary,
  balanceDisplay,
  configuredLitApiBase,
  configuredLitGroupId,
  configuredLitPkpId,
  configuredLitActionCid,
  formatPreviewValue,
}: {
  ready?: unknown;
  needsFreshAuthority?: unknown;
  supportsFreshAuthority?: unknown;
  warnings?: unknown;
  groupSummary?: unknown;
  balanceDisplay?: unknown;
  configuredLitApiBase?: unknown;
  configuredLitGroupId?: unknown;
  configuredLitPkpId?: unknown;
  configuredLitActionCid?: unknown;
  formatPreviewValue: PreviewFormatter;
}): AdminResourceDisplayState => {
  const normalizedWarnings = Array.isArray(warnings) ? warnings : [];
  const summary = asRecord(groupSummary);
  const walletCount = summary.walletCount == null ? null : Number(summary.walletCount);
  const actionCount = summary.actionCount == null ? null : Number(summary.actionCount);
  const hasHardConfigMiss = summary.hasConfiguredPkp === false || summary.hasConfiguredAction === false;
  const apiBase = toStr(configuredLitApiBase).trim();
  const groupId = toStr(configuredLitGroupId).trim();
  const pkpId = toStr(configuredLitPkpId).trim();
  const actionCid = toStr(configuredLitActionCid).trim();
  const normalizedBalanceDisplay = toStr(balanceDisplay).trim();
  return {
    address: '',
    display:
      supportsFreshAuthority === false
        ? tr('Worker update required')
        : needsFreshAuthority === true
          ? tr('Fresh authority required')
          : ready === true
            ? tr('Ready')
            : hasHardConfigMiss
              ? tr('Needs config')
              : normalizedWarnings.length
                ? tr('Needs review')
                : tr('Configured'),
    meta:
      [
        supportsFreshAuthority === false
          ? tr('Preserve required legacy content before updating the session Worker.')
          : '',
        needsFreshAuthority === true
          ? tr('The Worker requires a fresh Lit authority; old ciphertext is not migrated.')
          : '',
        apiBase ? formatPreviewValue(apiBase.replace(/^https?:\/\//, ''), 28) : '',
        normalizedBalanceDisplay ? tr('balance {balance}', { balance: normalizedBalanceDisplay }) : '',
        groupId ? tr('group {groupId}', { groupId: formatPreviewValue(groupId, 20) }) : '',
        pkpId
          ? summary.hasConfiguredPkp === true
            ? tr('PKP ready')
            : summary.hasConfiguredPkp === false
              ? tr('PKP missing')
              : tr('PKP unchecked')
          : walletCount != null
            ? trPlural(walletCount, '{count} wallet', '{count} wallets', { count: walletCount })
            : '',
        actionCid
          ? summary.hasConfiguredAction === true
            ? tr('Action ready')
            : summary.hasConfiguredAction === false
              ? tr('Action missing')
              : tr('Action unchecked')
          : actionCount != null
            ? trPlural(actionCount, '{count} action', '{count} actions', { count: actionCount })
            : '',
        normalizedWarnings.length
          ? trPlural(normalizedWarnings.length, '{count} warning', '{count} warnings', {
              count: normalizedWarnings.length,
            })
          : '',
      ]
        .filter(Boolean)
        .join(' • ') || tr('Lit Chipotle status loaded.'),
    loading: false,
    manualRefreshAvailable: true,
    ...(typeof supportsFreshAuthority === 'boolean' ? { supportsFreshAuthority } : {}),
  };
};

export const buildAdminLitErrorResource = (message: unknown): AdminResourceDisplayState => ({
  address: '',
  display: tr('Unable to load status'),
  meta: toStr(message),
  loading: false,
  manualRefreshAvailable: true,
});

export const getAdminLitResourceLabel = ({
  hasAccountApiKey,
  hasUsageApiKey,
  configuredLitApiBase,
  configuredLitGroupId,
  configuredLitPkpId,
  configuredLitActionCid,
}: {
  hasAccountApiKey?: unknown;
  hasUsageApiKey?: unknown;
  configuredLitApiBase?: unknown;
  configuredLitGroupId?: unknown;
  configuredLitPkpId?: unknown;
  configuredLitActionCid?: unknown;
} = {}): string =>
  hasAccountApiKey ||
  hasUsageApiKey ||
  toStr(configuredLitApiBase).trim() ||
  toStr(configuredLitGroupId).trim() ||
  toStr(configuredLitPkpId).trim() ||
  toStr(configuredLitActionCid).trim()
    ? tr('Lit Chipotle status')
    : tr('Lit sponsorship status');

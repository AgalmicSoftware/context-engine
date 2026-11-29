import { toStr } from '../../utilities/shared/primitives.js';
import { normalizePendingSbtDrafts } from './hooks/usePendingSbtDrafts.js';
import type { ChainIdLike } from '../shellTypes';

type UnknownRecord = Record<string, unknown>;
type SerializedPendingSbtSelection = { address: string; name: string; pending: true };

export type SbtSelection = UnknownRecord & {
  address?: string;
  sbtAddress?: unknown;
  value?: unknown;
  name?: unknown;
  label?: unknown;
  pending?: unknown;
  metadataPreview?: unknown;
};

export type PendingSbtDraftLike = UnknownRecord & {
  predictedAddress?: string;
  deployedAddress?: string;
  address?: unknown;
  displayName?: string;
  name?: unknown;
  metadataPreview?: unknown;
  authoringPayload?: unknown;
  sessionConfigOverride?: unknown;
  tokenURI?: string;
  metadataUploadStatus?: string;
  contractName?: string;
  symbol?: string;
  limitedNumber?: number | string;
  adminAddress?: string;
  mintingEndTimeUnix?: number | string;
  mintModeOnChain?: number | string;
  hasPasswordMintOnChain?: boolean;
  burnAuthEnum?: number | string;
  hashedPasswords?: string[];
  finalGroupPasswordHash?: string;
  create2Salt?: string;
  createOptions?: UnknownRecord;
  usesInviteCodes?: boolean;
  groupPassword?: string;
  passwordList?: string[];
  networkChainId?: ChainIdLike;
};

export const normalizeSbtSelection = (value: unknown): SbtSelection[] => {
  if (Array.isArray(value)) {
    return value
      .map((entry: unknown): SbtSelection | null => {
        if (!entry) return null;
        if (typeof entry === 'string') {
          const address = entry.trim();
          if (!address) return null;
          return { address, name: address };
        }
        if (typeof entry === 'object') {
          const row = entry as UnknownRecord;
          const address = toStr(row.address || row.sbtAddress || row.value).trim();
          if (!address) return null;
          return { ...row, address, name: row.name || row.label || address };
        }
        return null;
      })
      .filter((entry): entry is SbtSelection => !!entry);
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/[\n,]+/)
      .map((addr) => addr.trim())
      .filter(Boolean)
      .map((addr) => ({ address: addr, name: addr }));
  }
  return [];
};

export const serializeDefaultFeaturedSbtSelections = (
  value: unknown = [],
): Array<string | SerializedPendingSbtSelection> => {
  const seen = new Set<string>();
  // A public placeholder may remain selected, but the pending draft that can
  // authorize its deployment exists only in the mounted wizard's memory.
  return normalizeSbtSelection(value)
    .map((entry): string | SerializedPendingSbtSelection | null => {
      const address = toStr(entry?.address).trim();
      if (!address) return null;
      const lower = address.toLowerCase();
      if (seen.has(lower)) return null;
      seen.add(lower);
      if (entry?.pending === true) {
        return {
          address,
          name: toStr(entry?.name || entry?.label || address).trim() || address,
          pending: true,
        };
      }
      return address;
    })
    .filter((entry): entry is string | SerializedPendingSbtSelection => !!entry);
};

export const dedupeSbtSelection = (value: unknown = []): SbtSelection[] => {
  const seen = new Set<string>();
  return normalizeSbtSelection(value).filter((entry) => {
    const address = toStr(entry?.address).trim();
    if (!address) return false;
    const lower = address.toLowerCase();
    if (seen.has(lower)) return false;
    seen.add(lower);
    return true;
  });
};

export const buildPendingSbtSelection = (draftEntry: PendingSbtDraftLike = {}): SbtSelection | null => {
  const address = toStr(draftEntry?.predictedAddress || draftEntry?.address).trim();
  if (!address) return null;
  const displayName = toStr(draftEntry?.displayName || draftEntry?.name || address).trim() || address;
  return {
    address,
    name: `${displayName} (Pending)`,
    pending: true,
    metadataPreview: draftEntry?.metadataPreview || null,
  };
};

const buildDeployedSbtSelection = (draftEntry: PendingSbtDraftLike = {}): SbtSelection | null => {
  const address = toStr(draftEntry?.deployedAddress || draftEntry?.predictedAddress || draftEntry?.address).trim();
  if (!address) return null;
  const displayName = toStr(draftEntry?.displayName || draftEntry?.name || address).trim() || address;
  return {
    address,
    name: displayName,
    metadataPreview: draftEntry?.metadataPreview || null,
  };
};

export const promotePendingSbtSelectionsAfterDeploy = ({
  selections = [],
  deployedDrafts = [],
}: {
  selections?: unknown;
  deployedDrafts?: unknown;
} = {}): SbtSelection[] => {
  const promotedByAddress = new Map<string, SbtSelection>();
  normalizePendingSbtDrafts(deployedDrafts).forEach((draftEntry: PendingSbtDraftLike) => {
    const selection = buildDeployedSbtSelection(draftEntry);
    const addressLower = toStr(selection?.address).trim().toLowerCase();
    if (!addressLower || !selection) return;
    promotedByAddress.set(addressLower, selection);
  });
  if (!promotedByAddress.size) {
    return dedupeSbtSelection(normalizeSbtSelection(selections));
  }
  return dedupeSbtSelection(
    normalizeSbtSelection(selections).map((entry) => {
      const addressLower = toStr(entry?.address).trim().toLowerCase();
      if (!addressLower || entry?.pending !== true) return entry;
      return promotedByAddress.get(addressLower) || entry;
    }),
  );
};

import type { SbtActivityCacheEntry } from './sbtActivityCacheEntry';
import type { mergeSbtLiveProgressEntry } from '../session/mainSiteProgressHelpers';

export const sbtRuntime: {
  document: Document;
  ENABLE_TARGETED_SBT_METADATA_LOOKUP?: boolean;
  ENABLE_RPC_DEBUG_LOGGING?: boolean;
  MAX_SBT_INSTANCE_LISTENERS?: number | string;
} = globalThis;
export type ProgressArgs = NonNullable<Parameters<typeof mergeSbtLiveProgressEntry>[0]>;
export type ProgressEntry = NonNullable<ProgressArgs['nextPatch']>;
export type SbtState = {
  isSBTCacheReady: boolean;
  sbtCacheRevision: number;
  sbtScanProgressBySlug: Record<string, ProgressEntry>;
  sbtRealtimeCoverageBySlug: Record<string, unknown>;
};
export type NetworkFixture = Record<string, unknown> & {
  sbtList?: Record<string, Partial<SbtActivityCacheEntry> & { marker?: unknown }>;
};
export type SbtGroupFixture = Record<string, NetworkFixture>;
export type UserGroupFixture = Record<
  string,
  Record<
    string,
    Record<string, unknown> & {
      data?: Record<string, unknown> & { sbts?: unknown[] };
    }
  >
>;
export type StorageFixture = {
  sbtCache?: Record<string, SbtGroupFixture>;
  userCache?: Record<string, UserGroupFixture>;
};
export type HostOverrides = {
  initialState?: Partial<SbtState>;
  initialStorage?: StorageFixture;
  activeSlug?: string;
  chainId?: string | number | null;
  sessionScanScope?: string;
  currentPath?: string;
  account?: string;
  [key: string]: unknown;
};

export const readFixturePath = (value: unknown, path: PropertyKey[]): unknown => {
  let current = value;
  for (const key of path) {
    if (current === null || (typeof current !== 'object' && typeof current !== 'function'))
      throw new Error('Expected an object in the fixture path');
    current = Reflect.get(current, key);
  }
  return current;
};
export const cacheRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

export const fixtureRecord = (value: unknown): Record<string, unknown> => {
  const record = cacheRecord(value);
  if (!record) throw new Error('Expected a cached fixture record');
  return record;
};
export const fixtureArray = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw new Error('Expected a cached fixture array');
  return value;
};

import React from 'react';
import type UserPage from './UserPage';
import { presentFixture } from '../../utilities/web3/web3.testUtils';

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };
export type UserPageFixture = Omit<UserPage, 'props' | 'state' | 'deriveSessionSources'> & {
  deriveSessionSources: (
    ...args: Parameters<UserPage['deriveSessionSources']>
  ) => Partial<ReturnType<UserPage['deriveSessionSources']>>;
  readSessionSourcesFromStores?: (
    ...args: Parameters<UserPage['deriveSessionSources']>
  ) => Partial<ReturnType<UserPage['deriveSessionSources']>>;
  props: Mutable<UserPage['props']>;
  state: Mutable<UserPage['state']>;
};
export const userPageFixture = (instance: UserPage): UserPageFixture => instance;
export type UserPageTreeNode = React.ReactElement<Record<string, unknown> & { children?: React.ReactNode }>;
export const userPageGlobals: {
  document: Document;
  CE_USER_PROFILE_DEEP_SCAN_LOADING?: unknown;
  CE_USER_PROFILE_SCAN_ALL_SESSIONS_SURVEYS?: unknown;
  CE_USER_PROFILE_SCAN_ALL_SESSIONS_QUESTIONS?: unknown;
  CE_SESSION_SCAN_SCOPE?: unknown;
  CE_SESSION_SCAN_SLUGS?: unknown;
} = globalThis;
export const renderAnalyzeButtonFixture = (node: UserPageTreeNode): React.ReactElement<Record<string, unknown>> => {
  const props = node.props as React.ComponentProps<typeof import('./UserPageAnalyzeLinkControls').AnalyzeLinkArrival>;
  if (typeof props.children !== 'function') throw new Error('Expected an Analyze arrival render function');
  const button = props.children(false, () => {});
  if (!React.isValidElement<Record<string, unknown>>(button)) throw new Error('Expected an Analyze button element');
  return button;
};
export const sbtRefreshFixture = (
  node: UserPageTreeNode,
): React.ComponentProps<typeof import('../SBTs/SBTPage').default> => node.props;

export const fixtureSet = (value: unknown): Set<unknown> => {
  if (!(value instanceof Set)) throw new Error('Expected a fixture Set');
  return value;
};

type PartialOutput<T> = T extends readonly (infer Entry)[]
  ? PartialOutput<Entry>[]
  : T extends object
    ? { [Key in keyof T]?: PartialOutput<T[Key]> }
    : T;
type AsyncFixture<Fn extends (...args: never[]) => unknown> = (
  ...args: Parameters<Fn>
) => Promise<PartialOutput<Awaited<ReturnType<Fn>>>>;
export const opinionFixture = (
  call: typeof import('../../utilities/ai/aiClient').analyzeUserOpinions,
): ((
  ...args: Parameters<typeof call>
) => Promise<PartialOutput<Awaited<ReturnType<typeof call>>> & { card?: unknown }>) => call;
export const pictureFixture = (
  call: typeof import('../../utilities/ai/aiClient').fetchAnalysisCardPicture,
): AsyncFixture<typeof call> => call;
export const readCardFixture = (
  call: typeof import('../../utilities/analysisCard/analysisCardSaved').readSavedAnalysisCard,
): AsyncFixture<typeof call> => call;
export const publishCardFixture = (
  call: typeof import('../../utilities/analysisCard/analysisCardSaved').publishSavedAnalysisCard,
): AsyncFixture<typeof call> => call;
export type AnalysisCacheLocation = { slug: string; networkID: string; addressLower: string };

export type UserPagePropsFixture = Partial<React.ComponentProps<typeof UserPage>> & {
  activeSessionSlug?: string;
  viewAddress?: string;
  account?: string;
  network?: { id?: string | number; chainId?: string | number } | null;
  [key: string]: unknown;
};
export const spreadFixture = (value: unknown): Record<PropertyKey, unknown> => Object(value);

type NoopProfileMethods =
  | 'loadPersistedUsername'
  | 'loadDataFromCache'
  | 'checkIfBookmarked'
  | 'loadNicknameFromCache'
  | 'startProfileDeepScan'
  | '_checkAiAvailability';
export const noopProfileFixture = (
  instance: UserPageFixture,
): Omit<UserPageFixture, NoopProfileMethods> & {
  [Key in NoopProfileMethods]: (...args: Parameters<UserPage[Key]>) => ReturnType<UserPage[Key]> | void;
} => instance;

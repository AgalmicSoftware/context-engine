import React from 'react';
import type UserPage from './UserPage';
import { presentFixture } from '../../utilities/web3/web3.testUtils';

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };
export type UserPageFixture = Omit<UserPage, 'props' | 'state'> & {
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

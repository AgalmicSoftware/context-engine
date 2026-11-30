import { userPageFixture } from './userPageFixtures.testUtils';
import { presentFixture } from '../../utilities/web3/web3.testUtils';
/** @file UserPage.cacheRefresh.testUtils.tsx */
import type { ComponentProps, ComponentType, FunctionComponent, ReactElement, ReactNode } from 'react';
import UserPage from './UserPage';
import { checkSponsoredAccess } from '../../utilities/web3/sponsoredAccess.js';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import * as contractScriptsModule from '../../utilities/web3/chainGateway.js';

type TestElement = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
const testGlobal: typeof globalThis & {
  CE_USER_PROFILE_DEEP_SCAN_LOADING?: unknown;
  CE_USER_PROFILE_SCAN_ALL_SESSIONS_SURVEYS?: unknown;
  CE_USER_PROFILE_SCAN_ALL_SESSIONS_QUESTIONS?: unknown;
  CE_SESSION_SCAN_SCOPE?: unknown;
  CE_SESSION_SCAN_SLUGS?: unknown;
} = globalThis;

jest.mock('../../utilities/crypto/litProtocol.js', () => ({
  getGlobalLitHooks: jest.fn(() => null),
}));

jest.mock('../../utilities/crypto/cryptography.js', () => ({
  cryptoUtils: {
    decryptSingleField: jest.fn(),
  },
}));

jest.mock('../../utilities/web3/sponsoredAccess.js', () => ({
  checkSponsoredAccess: jest.fn(),
}));

jest.mock('utilities/ai/aiClient.js', () => ({
  analyzeUserOpinions: jest.fn(async () => ({
    summary: 'summary',
    details: 'details',
    name: 'name',
    historicalAlignment: {},
  })),
}));

export const makeInstance = (props: Partial<ComponentProps<typeof UserPage>> = {}) => {
  const instance = new UserPage({
    viewAddress: '0x00000000000000000000000000000000000000aa',
    network: { id: 84532 },
    isSurveyCacheReady: true,
    isQuestionCacheReady: true,
    isResponsesCacheReady: true,
    isSBTCacheReady: true,
    sbtCacheRevision: 0,
    questionResponsesNonce: 0,
    ...props,
  });

  instance._isMounted = true;
  instance.setState = jest.fn((update, cb) => {
    const patch = typeof update === 'function' ? update(instance.state, instance.props) : update;
    if (patch && typeof patch === 'object') {
      instance.state = { ...instance.state, ...patch };
    }
    if (typeof cb === 'function') cb();
  });

  return userPageFixture(instance);
};

export const createDeferred = <T = unknown,>() => {
  let resolve: ((value: T | PromiseLike<T>) => void) | undefined;
  let reject: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {
    promise,
    resolve: presentFixture<(value: T | PromiseLike<T>) => void>(resolve),
    reject: presentFixture<(reason?: unknown) => void>(reject),
  };
};

export const REGISTRY_CACHE_KEY = 'dg:sessionRegistryCache:v1';

export const collectTreeNodes = (
  node: ReactNode,
  predicate: (node: TestElement) => boolean,
  acc: TestElement[] = [],
): TestElement[] => {
  if (node == null) return acc;
  if (Array.isArray(node)) {
    node.forEach((child) => collectTreeNodes(child, predicate, acc));
    return acc;
  }
  if (typeof node !== 'object') return acc;
  const element = node as TestElement;
  if (predicate(element)) acc.push(element);
  const rendered = renderResolvableComponent(element);
  if (rendered !== null) return collectTreeNodes(rendered, predicate, acc);
  return collectTreeNodes(element?.props?.children, predicate, acc);
};

export const getNodeTypeName = (node: TestElement | null | undefined): string => {
  const type = node?.type;
  if (!type) return '';
  if (typeof type === 'string') return type;
  const component = type as ComponentType;
  return String(component.displayName || component.name || '');
};

const RESOLVABLE_USER_PAGE_COMPONENTS = new Set([
  'UserPageDeepScanStatusIndicator',
  'UserPageDeepScanProgressPanel',
  'UserPageHeader',
  'UserPageQuestionSection',
  'UserPageSbtSection',
  'UserPageSurveySection',
]);

const resolvedComponentCache = new WeakMap<TestElement, ReactNode>();

const renderResolvableComponent = (node: TestElement): ReactNode => {
  const typeName = getNodeTypeName(node);
  if (!RESOLVABLE_USER_PAGE_COMPONENTS.has(typeName)) return null;
  if (typeof node?.type !== 'function') return null;
  if (resolvedComponentCache.has(node)) return resolvedComponentCache.get(node);
  const renderComponent = node.type as FunctionComponent<TestElement['props']>;
  const rendered = renderComponent(node.props || {});
  resolvedComponentCache.set(node, rendered);
  return rendered;
};

export const treeHasText = (node: ReactNode, text: string): boolean => {
  if (node == null) return false;
  if (Array.isArray(node)) return node.some((child) => treeHasText(child, text));
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node).includes(text);
  }
  if (typeof node !== 'object') return false;
  const element = node as TestElement;
  const rendered = renderResolvableComponent(element);
  if (rendered !== null) return treeHasText(rendered, text);
  return treeHasText(element?.props?.children, text);
};

export const setupUserPageCacheRefreshTestLifecycle = () => {
  beforeEach(() => {
    jest.mocked(checkSponsoredAccess).mockResolvedValue({
      status: 'unknown',
      gate: null,
      resourceKey: 'default',
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    try {
      delete testGlobal.CE_USER_PROFILE_DEEP_SCAN_LOADING;
    } catch (_) {}
    try {
      delete testGlobal.CE_USER_PROFILE_SCAN_ALL_SESSIONS_SURVEYS;
    } catch (_) {}
    try {
      delete testGlobal.CE_USER_PROFILE_SCAN_ALL_SESSIONS_QUESTIONS;
    } catch (_) {}
    try {
      delete testGlobal.CE_SESSION_SCAN_SCOPE;
    } catch (_) {}
    try {
      delete testGlobal.CE_SESSION_SCAN_SLUGS;
    } catch (_) {}
    try {
      localStorage.removeItem('ce:aiSettings:v1');
    } catch (_) {}
    try {
      localStorage.removeItem('ce:sessionScanScope');
    } catch (_) {}
    try {
      localStorage.removeItem('ce:sessionScanSlugs');
    } catch (_) {}
  });
};

export { UserPage, checkSponsoredAccess, cacheScripts, contractScriptsModule };

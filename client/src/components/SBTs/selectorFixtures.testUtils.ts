import type SBTSelector from './SBTSelector';
type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };
export const selectorFixture = (
  instance: SBTSelector,
): Omit<SBTSelector, 'props' | 'state'> & {
  props: Mutable<SBTSelector['props']>;
  state: Mutable<SBTSelector['state']>;
} => instance;

export const selectorRuntime: {
  document: Document;
  CE_SESSION_SCAN_SCOPE?: unknown;
  CE_SESSION_SCAN_SLUGS?: unknown;
  CE_SBT_SELECTOR_AUTO_SEARCH_OTHER_SESSIONS?: unknown;
} = globalThis;

type Gateway = typeof import('../../utilities/web3/chainGateway');
type Lists = Gateway['getSessionLists'];
export const sessionListsFixture = (
  api: Gateway,
): Omit<Gateway, 'getSessionLists'> & {
  getSessionLists: (...args: Parameters<Lists>) => Partial<ReturnType<Lists>>;
} => api;

type DisplayApi = typeof import('../../utilities/sbt/sbtDisplayNames');
type Hydrate = DisplayApi['hydrateSbtDisplayNameTargeted'];
export type HydrationFixtureOutput = Partial<Awaited<ReturnType<Hydrate>>>;
export const displayHydrationFixture = (
  api: DisplayApi,
): Omit<DisplayApi, 'hydrateSbtDisplayNameTargeted'> & {
  hydrateSbtDisplayNameTargeted: (...args: Parameters<Hydrate>) => Promise<HydrationFixtureOutput>;
} => api;

type AddressLoader = import('./sbtSelectorRuntimePorts').ContractScriptsSbtAddressLoader['getAllSbtAddressesCached'];
type DiscoveryOptions = NonNullable<Parameters<AddressLoader>[2]>;
type DiscoveryOptionsFixture = Omit<DiscoveryOptions, 'onDiscoveredAddresses'> & {
  onDiscoveredAddresses?: DiscoveryOptions['onDiscoveredAddresses'] | null;
};
export const discoveryOptionsFixture = (value: unknown): DiscoveryOptionsFixture => {
  if (!value || typeof value !== 'object') throw new TypeError('Expected discovery options');
  const callback = Reflect.get(value, 'onDiscoveredAddresses');
  if (callback != null && typeof callback !== 'function') throw new TypeError('Expected a discovery callback');
  return value as DiscoveryOptionsFixture;
};

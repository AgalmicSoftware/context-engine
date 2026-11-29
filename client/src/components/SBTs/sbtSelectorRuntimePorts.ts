export type UnknownRecord = Record<string, unknown>;

export type SbtSelectorLogMethod = (...args: unknown[]) => void;

export type SbtSelectorLogger = UnknownRecord & {
  log: SbtSelectorLogMethod;
};

export type EnsureLightSbtUniverse = (slugs: string[], options?: { forceExactSlugs?: boolean }) => unknown;

export type SbtDisplayNameTargetedArgs = {
  address?: unknown;
  addresses?: unknown;
  chainId?: unknown;
  metadataLookupConfig?: unknown;
  preferredSlug?: unknown;
  writeBack?: boolean;
};

export type SbtDisplayNameTargetedResult = UnknownRecord & {
  address?: unknown;
  image?: unknown;
  info?: unknown;
  name?: unknown;
};

export type ResolveSbtDisplayLabelArgs = {
  address?: unknown;
  fallback?: string;
  preferredSlug?: unknown;
  sbtInfo?: unknown;
};

export type ResolveSbtDisplayLabelTyped = (args: ResolveSbtDisplayLabelArgs) => unknown;

export type HydrateSbtDisplayNameTargeted = (
  args?: SbtDisplayNameTargetedArgs,
) => Promise<SbtDisplayNameTargetedResult | null | undefined>;

export type WarmSbtDisplayNamesTargeted = (
  args?: SbtDisplayNameTargetedArgs,
) => Promise<Array<SbtDisplayNameTargetedResult | null | undefined> | null | undefined>;

export type WriteCacheTyped = (namespace: string, slug?: string, value?: unknown) => Promise<unknown>;

export type ContractScriptsSbtAddressLoader = UnknownRecord & {
  getAllSbtAddressesCached: (
    mode: unknown,
    discoveryRef: unknown,
    options?: {
      onDiscoveredAddresses?: (payload?: { addresses?: unknown }) => void;
    },
  ) => Promise<unknown>;
};

type BindSbtSelectorRuntimePortsArgs = {
  contractScripts: () => ContractScriptsSbtAddressLoader;
  hydrateSbtDisplayNameTargeted: () => HydrateSbtDisplayNameTargeted;
  logger: () => SbtSelectorLogger;
  resolveSbtDisplayLabel: () => ResolveSbtDisplayLabelTyped;
  warmSbtDisplayNamesTargeted: () => WarmSbtDisplayNamesTargeted;
  writeCache: () => WriteCacheTyped;
};

export type SbtSelectorRuntimePorts = {
  contractScripts: ContractScriptsSbtAddressLoader;
  hydrateSbtDisplayNameTargeted: HydrateSbtDisplayNameTargeted;
  logger: SbtSelectorLogger;
  resolveSbtDisplayLabel: ResolveSbtDisplayLabelTyped;
  warmSbtDisplayNamesTargeted: WarmSbtDisplayNamesTargeted;
  writeCache: WriteCacheTyped;
};

export const bindSbtSelectorRuntimePorts = ({
  contractScripts,
  hydrateSbtDisplayNameTargeted,
  logger,
  resolveSbtDisplayLabel,
  warmSbtDisplayNamesTargeted,
  writeCache,
}: BindSbtSelectorRuntimePortsArgs): SbtSelectorRuntimePorts => {
  const readContractScripts = (): ContractScriptsSbtAddressLoader => contractScripts();
  const readHydrateSbtDisplayNameTargeted = (): HydrateSbtDisplayNameTargeted => hydrateSbtDisplayNameTargeted();
  const readResolveSbtDisplayLabel = (): ResolveSbtDisplayLabelTyped => resolveSbtDisplayLabel();
  const readWarmSbtDisplayNamesTargeted = (): WarmSbtDisplayNamesTargeted => warmSbtDisplayNamesTargeted();
  const readWriteCache = (): WriteCacheTyped => writeCache();

  return {
    contractScripts: {
      getAllSbtAddressesCached: (mode, discoveryRef, options) =>
        readContractScripts().getAllSbtAddressesCached(mode, discoveryRef, options),
    },
    hydrateSbtDisplayNameTargeted: (args) => readHydrateSbtDisplayNameTargeted()(args),
    logger: logger(),
    resolveSbtDisplayLabel: (args) => readResolveSbtDisplayLabel()(args),
    warmSbtDisplayNamesTargeted: (args) => readWarmSbtDisplayNamesTargeted()(args),
    writeCache: (namespace, slug, value) => readWriteCache()(namespace, slug, value),
  };
};

export const isEnsureLightSbtUniverse = (value: unknown): value is EnsureLightSbtUniverse =>
  typeof value === 'function';

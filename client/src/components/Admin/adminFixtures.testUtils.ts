import type React from 'react';
import type { ethers } from 'ethers';
type FixtureCall<Fn extends (...args: never[]) => unknown> = (
  ...args: Parameters<Fn>
) => ReturnType<Fn> extends Promise<infer Result>
  ? Promise<Partial<Result> | undefined>
  : Partial<ReturnType<Fn>> | void;
type Registry = typeof import('../../utilities/web3/sessionRegistry');
type WorkerAuth = typeof import('../../utilities/worker/workerAuth');
type Arweave = (typeof import('../../utilities/arweave/arweaveClient'))['arweaveClient'];
export type AdminMockTypes = {
  mockResolveCorsProxyUrl: FixtureCall<
    (typeof import('../../utilities/worker/corsProxy'))['corsProxyUtils']['resolveCorsProxyUrl']
  >;
  mockLoadSessionRegistryCache: FixtureCall<Registry['loadSessionRegistryCache']>;
  mockGetAllSessionEntries: FixtureCall<Registry['sessionRegistryStore']['getAllSessionEntries']>;
  mockBuildSignedAdminActionAuth: (...args: Parameters<WorkerAuth['buildSignedAdminActionAuth']>) => Promise<
    Omit<Partial<Awaited<ReturnType<WorkerAuth['buildSignedAdminActionAuth']>>>, 'action' | 'slug'> & {
      action?: unknown;
      slug?: unknown;
    }
  >;
  mockFetchWorkerWithAuth: FixtureCall<WorkerAuth['fetchWorkerWithAuth']>;
  mockBuildSiweMessage: WorkerAuth['buildSiweMessage'];
  mockSetSessionFieldsOnChain: FixtureCall<Registry['setSessionFieldsOnChain']>;
  mockUploadSessionMetadata: FixtureCall<Registry['uploadSessionMetadata']>;
  mockUpdateSessionMetadataOnChain: FixtureCall<Registry['updateSessionMetadataOnChain']>;
  mockUpsertSessionRegistryCache: FixtureCall<Registry['upsertSessionRegistryCache']>;
  mockFetchSessionFromRegistry: FixtureCall<Registry['fetchSessionFromRegistry']>;
  mockUploadDataToArweave: FixtureCall<Arweave['uploadDataToArweave']>;
  mockBuildArweaveGatewayUrl: Arweave['buildArweaveGatewayUrl'];
  mockNormalizeSessionMediaUrl: typeof import('../../domains/sessions/sessionMediaUrls').normalizeSessionMediaUrl;
  mockReadArweaveWalletBalance: FixtureCall<Arweave['readArweaveWalletBalance']>;
  mockFormatWinstonToAr: Arweave['formatWinstonToAr'];
  mockGetReadProviderForChain: FixtureCall<typeof import('../../utilities/web3/rpcProviders').getReadProviderForChain>;
};
export type AdminRenderOptions = Partial<React.ComponentProps<typeof import('./AdminPage').default>>;
export type AdminConfigFixture = Record<string, unknown>;
export type AdminConfigOverrides = Record<string, unknown> & { __registry?: Record<string, unknown> };
export type Web3ProviderSpy = jest.SpyInstance<
  import('../../utilities/web3/web3.testUtils').ProviderFixture,
  ConstructorParameters<typeof ethers.providers.Web3Provider>
>;
export type ReadProviderMock = Pick<jest.Mocked<ethers.providers.Provider>, 'getBalance' | 'getBlockNumber'>;

export const imageRuntime: { Image: new (...args: ConstructorParameters<typeof Image>) => Partial<HTMLImageElement> } =
  globalThis;

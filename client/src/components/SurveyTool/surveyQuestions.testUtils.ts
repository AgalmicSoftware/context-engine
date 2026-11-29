import type { cryptoUtils } from '../../utilities/crypto/cryptography';
export { presentFixture, fixtureRecord } from '../../utilities/web3/web3.testUtils';
export { readCacheFixture, cacheFixtureObject, cacheFixtureArray } from '../../utilities/survey/survey.testUtils';

type CryptoApi = typeof cryptoUtils;
export type CryptoOutput = Awaited<ReturnType<CryptoApi['decryptMultipleAnswers']>>;
type MockCryptoCall<F extends (...args: never[]) => unknown> = (
  ...args: Parameters<F>
) => Promise<Partial<Awaited<ReturnType<F>>>>;
type CryptoFixture = Omit<
  CryptoApi,
  'getProviderKind' | 'encryptMultipleAnswers' | 'decryptMultipleAnswers' | 'decryptSingleField'
> & {
  encryptMultipleAnswers: MockCryptoCall<CryptoApi['encryptMultipleAnswers']>;
  decryptMultipleAnswers: MockCryptoCall<CryptoApi['decryptMultipleAnswers']>;
  decryptSingleField: MockCryptoCall<CryptoApi['decryptSingleField']>;
  getProviderKind: (
    ...args: Parameters<CryptoApi['getProviderKind']>
  ) => ReturnType<CryptoApi['getProviderKind']> | 'browser';
};

// Existing crypto stubs return only the fields used by the scenario. Keep the
// original object so spying on this partial-output view replaces the same methods.
// The browser label exercises the existing non-passkey stubs.
export const cryptoFixture = (api: CryptoApi): CryptoFixture => api;

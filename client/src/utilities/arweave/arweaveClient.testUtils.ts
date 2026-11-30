import type Arweave from 'arweave';

export type ResponseFixture = Partial<Omit<Response, 'headers' | 'clone'>> & {
  headers?: Pick<Headers, 'get'>;
  clone?: () => ResponseFixture;
};
export type FetchFixture = (...args: Parameters<typeof fetch>) => Promise<ResponseFixture>;

export const arweaveRuntime: {
  fetch: FetchFixture;
  Buffer: typeof Buffer | undefined;
  CE_ARWEAVE_DIRECT_TO_AR_IO?: boolean;
  CE_ARWEAVE_GATEWAYS?: string | string[];
  CE_ARWEAVE_GATEWAY_URL?: string;
  CE_ARWEAVE_AR_IO_URL?: string;
  CE_ARWEAVE_PREFLIGHT_SESSION_METADATA?: boolean;
  CE_ARWEAVE_PREFLIGHT_SBT_METADATA?: boolean;
  CE_ARWEAVE_PREFLIGHT_RESPONSE_PAYLOADS?: boolean;
  __CE_ARWEAVE_UPLOAD_FALLBACK__?: unknown;
} = globalThis;
export const fetchMock = () => jest.mocked(arweaveRuntime.fetch);

export type CorsResolutionOptions = {
  sessionSlug?: unknown;
  sessionConfig?: unknown;
  context?: unknown;
  allowDemoFallback?: boolean;
};
export type CorsResolutionFixture = { url: string; session: Record<string, unknown> };

export type TransactionFixture = Partial<Awaited<ReturnType<Arweave['createTransaction']>>>;
export type CreateTransactionFixture = (
  ...args: Parameters<Arweave['createTransaction']>
) => Promise<TransactionFixture>;
export type SdkFixture = {
  wallets?: Pick<Arweave['wallets'], 'jwkToAddress'>;
  createTransaction?: CreateTransactionFixture;
  transactions?: {
    sign?: Arweave['transactions']['sign'];
    getUploader?: (
      ...args: Parameters<Arweave['transactions']['getUploader']>
    ) => Promise<Partial<Awaited<ReturnType<Arweave['transactions']['getUploader']>>>>;
    post?: (
      ...args: Parameters<Arweave['transactions']['post']>
    ) => Promise<Partial<Awaited<ReturnType<Arweave['transactions']['post']>>>>;
  };
};
export type SdkBoundary = { init: (...args: Parameters<typeof Arweave.init>) => SdkFixture };

export const readRetryTime = (error: unknown): unknown =>
  error !== null && (typeof error === 'object' || typeof error === 'function')
    ? Reflect.get(error, 'nextRetryAtMs')
    : undefined;

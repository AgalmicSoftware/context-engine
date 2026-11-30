export type ResponseFixture = Partial<Omit<Response, 'clone'>> & { clone?: () => ResponseFixture };
export type FetchFixture = (...args: Parameters<typeof fetch>) => Promise<ResponseFixture>;
export const fetchRuntime: { fetch: FetchFixture } = globalThis;
export const mockFetch = () => jest.mocked(fetchRuntime.fetch);
export type WalletRequest = { method: string; params?: unknown[] };
export type StoreFixture = {
  getState: jest.Mock<
    {
      profile: { account?: string; provider?: string; network?: { id: number } };
      sessionState: Record<string, unknown>;
    },
    []
  >;
  subscribe: jest.Mock<() => void, [() => void]>;
};
export const loadStore = () => jest.requireMock<{ default: StoreFixture }>('../../store.js').default;
export const presentFixture = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('Expected a populated fixture');
  return value;
};
export const fetchInit = (index: number): RequestInit => presentFixture(mockFetch().mock.calls[index][1]);
export const broadcastRuntime: {
  BroadcastChannel?: new (name: string) => {
    postMessage: (data: unknown) => void;
  };
} = globalThis;
export const fixtureString = (value: unknown): string => {
  if (typeof value !== 'string') throw new Error('Expected a fixture string');
  return value;
};

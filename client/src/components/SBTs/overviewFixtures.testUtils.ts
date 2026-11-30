type Gateway = typeof import('../../utilities/web3/chainGateway');
type ConfigMocks = 'getSessionConfigBySlug' | 'getDemoSessionConfigBySlug' | 'getSessionConfigBySlugOrDefault';
export type OverviewLists = (
  ...args: Parameters<Gateway['getSessionLists']>
) => Partial<ReturnType<Gateway['getSessionLists']>>;

// The module factory replaces these named exports and retains the real default gateway.
export type OverviewGatewayFixture = Omit<Gateway, ConfigMocks | 'getSessionLists'> &
  jest.Mocked<Pick<Gateway, ConfigMocks>> & {
    getSessionLists: jest.MockedFunction<OverviewLists>;
  };

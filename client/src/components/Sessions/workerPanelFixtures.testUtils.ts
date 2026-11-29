type Gateway = typeof import('../../utilities/web3/chainGateway');
type GetSbtMetadata = Gateway['default']['getSbtMetadata'];
export type WorkerPanelGatewayMock = jest.Mocked<Omit<Gateway, 'default'>> & {
  default: Omit<Gateway['default'], 'getSbtMetadata'> & {
    getSbtMetadata: jest.MockedFunction<
      (...args: Parameters<GetSbtMetadata>) => Promise<Partial<Awaited<ReturnType<GetSbtMetadata>>>>
    >;
  };
};

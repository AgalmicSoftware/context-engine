import { presentFixture } from './session.testUtils';
import { fixtureString } from '../web3/web3.testUtils';
export {};

jest.mock('../../utilities/web3/chainGateway.js', () => ({
  __esModule: true,
  getSessionConfigBySlug: jest.fn(),
  getSessionConfigBySlugOrDefault: jest.fn(),
  getSessionChainId: jest.fn(),
  getSessionNetwork: jest.fn(),
}));

jest.mock('./sessionSlug.js', () => ({
  __esModule: true,
  canonicalizeSessionSlug: jest.fn(),
}));

jest.mock('../../utilities/survey/questionRouting.js', () => ({
  __esModule: true,
  resolveStrictSessionValue: jest.fn(),
}));

const {
  getSessionCfg,
  getSessionChainId,
  getSessionNetwork,
}: typeof import('./mainSiteSessionConfig.js') = require('./mainSiteSessionConfig.js');
const contractScriptsModule: {
  getSessionConfigBySlug: jest.MockedFunction<(slug: unknown) => unknown>;
  getSessionConfigBySlugOrDefault: jest.MockedFunction<(slug: unknown) => unknown>;
  getSessionChainId: jest.MockedFunction<(slug: string) => unknown>;
  getSessionNetwork: jest.MockedFunction<(slug: string) => unknown>;
} = require('../../utilities/web3/chainGateway.js');
const sessionSlugModule: jest.Mocked<typeof import('./sessionSlug.js')> = require('./sessionSlug.js');
const questionRoutingModule: jest.Mocked<
  typeof import('../../utilities/survey/questionRouting.js')
> = require('../../utilities/survey/questionRouting.js');

describe('mainSiteSessionConfig', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sessionSlugModule.canonicalizeSessionSlug.mockImplementation((slug) =>
      String(slug || '')
        .trim()
        .toLowerCase(),
    );
    contractScriptsModule.getSessionConfigBySlugOrDefault.mockImplementation((slug) => ({
      slug,
      source: 'default',
    }));
    questionRoutingModule.resolveStrictSessionValue.mockImplementation((slug, _strictLookup, resolver) =>
      presentFixture(resolver)(fixtureString(slug)),
    );
  });

  describe('getSessionCfg', () => {
    it('normalizes falsy slugs and falls back to the default session config when empty', () => {
      const result = getSessionCfg(null);

      expect(sessionSlugModule.canonicalizeSessionSlug).toHaveBeenCalledWith('');
      expect(contractScriptsModule.getSessionConfigBySlugOrDefault).toHaveBeenCalledWith('');
      expect(questionRoutingModule.resolveStrictSessionValue).not.toHaveBeenCalled();
      expect(result).toEqual({ slug: '', source: 'default' });
    });

    it('resolves non-empty slugs through resolveStrictSessionValue', () => {
      const cfg = { slug: 'edge', source: 'strict' };
      contractScriptsModule.getSessionConfigBySlug.mockImplementation((slug) => ({
        slug,
        source: 'strict',
      }));
      questionRoutingModule.resolveStrictSessionValue.mockImplementation((slug, strictLookup, resolver) => {
        expect(strictLookup).toBe(contractScriptsModule.getSessionConfigBySlug);
        return presentFixture(resolver)(fixtureString(slug));
      });

      const result = getSessionCfg(' Edge ');

      expect(sessionSlugModule.canonicalizeSessionSlug).toHaveBeenCalledWith(' Edge ');
      expect(questionRoutingModule.resolveStrictSessionValue).toHaveBeenCalledWith(
        'edge',
        contractScriptsModule.getSessionConfigBySlug,
        expect.any(Function),
      );
      expect(contractScriptsModule.getSessionConfigBySlug).toHaveBeenCalledWith('edge');
      expect(result).toEqual(cfg);
    });
  });

  describe('getSessionChainId', () => {
    it('passes the normalized slug through resolveStrictSessionValue with the chain resolver', () => {
      contractScriptsModule.getSessionChainId.mockReturnValue(84532);

      const result = getSessionChainId(' Edge ');

      expect(sessionSlugModule.canonicalizeSessionSlug).toHaveBeenCalledWith(' Edge ');
      expect(questionRoutingModule.resolveStrictSessionValue).toHaveBeenCalledWith(
        'edge',
        contractScriptsModule.getSessionConfigBySlug,
        contractScriptsModule.getSessionChainId,
      );
      expect(result).toBe(84532);
    });

    it('returns null when the resolved chain id is not a positive finite number', () => {
      contractScriptsModule.getSessionChainId.mockReturnValue('not-a-chain');

      expect(getSessionChainId(' Edge ')).toBeNull();
    });
  });

  describe('getSessionNetwork', () => {
    it('passes the normalized slug through resolveStrictSessionValue with the network resolver', () => {
      const network = { id: 84532, name: 'Base Sepolia' };
      contractScriptsModule.getSessionNetwork.mockReturnValue(network);

      const result = getSessionNetwork(' Edge ');

      expect(sessionSlugModule.canonicalizeSessionSlug).toHaveBeenCalledWith(' Edge ');
      expect(questionRoutingModule.resolveStrictSessionValue).toHaveBeenCalledWith(
        'edge',
        contractScriptsModule.getSessionConfigBySlug,
        contractScriptsModule.getSessionNetwork,
      );
      expect(result).toBe(network);
    });

    it('returns null when the resolved network is not an object', () => {
      contractScriptsModule.getSessionNetwork.mockReturnValue('84532');

      expect(getSessionNetwork(' Edge ')).toBeNull();
    });
  });
});

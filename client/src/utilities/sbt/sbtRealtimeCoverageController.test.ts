export {};
jest.mock('../session/sessionNaming.js', () => ({
  __esModule: true,
  normalizeSessionSlug: jest.fn((s: unknown) => String(s || '')),
}));

const {
  createSbtRealtimeCoverageController,
}: typeof import('./sbtRealtimeCoverageController.js') = require('./sbtRealtimeCoverageController.js');
const {
  normalizeSessionSlug: normalizeSessionSlugImpl,
}: typeof import('../session/sessionNaming.js') = require('../session/sessionNaming.js');
const normalizeSessionSlug = jest.mocked(normalizeSessionSlugImpl);

type StateSetter = NonNullable<NonNullable<Parameters<typeof createSbtRealtimeCoverageController>[0]>['setState']>;
type State = NonNullable<Parameters<Parameters<StateSetter>[0]>[0]>;

const createStateHost = () => {
  let state: State = {
    sbtRealtimeCoverageBySlug: {},
  };
  return {
    getState: () => state,
    setState: jest.fn((updater: Parameters<StateSetter>[0], cb?: Parameters<StateSetter>[1]) => {
      const patch = typeof updater === 'function' ? updater(state) : updater;
      if (patch && typeof patch === 'object') state = { ...state, ...patch };
      if (typeof cb === 'function') cb();
    }),
  };
};

describe('createSbtRealtimeCoverageController', () => {
  beforeEach(() => {
    normalizeSessionSlug.mockImplementation((s) => String(s || ''));
  });

  it('sets and clears realtime coverage flags per group', () => {
    const host = createStateHost();
    const controller = createSbtRealtimeCoverageController({ setState: host.setState });

    controller.setSbtRealtimeCoverageForGroup('alpha', true);
    expect(host.getState().sbtRealtimeCoverageBySlug).toEqual({ alpha: true });

    controller.clearSbtRealtimeCoverageForGroup('alpha');
    expect(host.getState().sbtRealtimeCoverageBySlug).toEqual({});
  });

  it('does not rewrite state when the requested coverage value is already current', () => {
    const host = createStateHost();
    const controller = createSbtRealtimeCoverageController({ setState: host.setState });

    controller.setSbtRealtimeCoverageForGroup('alpha', true);
    controller.setSbtRealtimeCoverageForGroup('alpha', true);
    controller.clearSbtRealtimeCoverageForGroup('beta');

    expect(host.setState).toHaveBeenCalledTimes(3);
    expect(host.getState().sbtRealtimeCoverageBySlug).toEqual({ alpha: true });
  });
});

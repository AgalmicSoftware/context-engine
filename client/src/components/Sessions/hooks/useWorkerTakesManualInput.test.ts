import { act, renderHook } from '@testing-library/react';

import useWorkerTakesManualInput, { useWorkerHasGoogleSignInSwitch } from './useWorkerTakesManualInput';
import { readWorkerHasGoogleSignInSwitch, readWorkerTakesManualInput } from '../../../domains/worker/workerRelease';

const mockDeploys = { ownRelease: false };
jest.mock('../../../variables/publicDeploymentConfig', () => ({
  get DEPLOYS_OWN_RELEASE_WORKER() {
    return mockDeploys.ownRelease;
  },
}));
jest.mock('../../../domains/worker/workerRelease', () => ({
  readWorkerHasGoogleSignInSwitch: jest.fn(),
  readWorkerTakesManualInput: jest.fn(),
}));

const read = readWorkerTakesManualInput as jest.MockedFunction<typeof readWorkerTakesManualInput>;
const readGoogle = readWorkerHasGoogleSignInSwitch as jest.MockedFunction<typeof readWorkerHasGoogleSignInSwitch>;

describe('useWorkerHasGoogleSignInSwitch', () => {
  afterEach(() => {
    readGoogle.mockReset();
    mockDeploys.ownRelease = false;
  });

  it("says yes with no Worker verified where Create deploys the site's own release, as the hosted site does", () => {
    mockDeploys.ownRelease = true;
    const { result } = renderHook(() => useWorkerHasGoogleSignInSwitch('', 'lib'));
    expect(result.current).toBe(true);
    expect(readGoogle).not.toHaveBeenCalled();
  });

  it('says no while no Worker is verified, and asks a verified one', async () => {
    readGoogle.mockResolvedValue(true);
    const { result, rerender } = renderHook(({ url }) => useWorkerHasGoogleSignInSwitch(url, 'lib'), {
      initialProps: { url: '' },
    });
    // The Worker Create deploys here is the pinned one, of the release before this: not yet known to keep the choice.
    expect(result.current).toBe(false);
    expect(readGoogle).not.toHaveBeenCalled();
    rerender({ url: 'https://worker.example' });
    expect(result.current).toBe(false);
    await act(async () => {});
    expect(readGoogle).toHaveBeenCalledWith('https://worker.example', 'lib');
    expect(result.current).toBe(true);
  });
});

describe('useWorkerTakesManualInput', () => {
  afterEach(() => {
    read.mockReset();
  });

  it('says yes without asking while no Worker is verified: Create deploys one from this release', () => {
    const { result } = renderHook(() => useWorkerTakesManualInput('', 'lib'));
    expect(result.current).toBe(true);
    expect(read).not.toHaveBeenCalled();
  });

  it('asks a verified Worker once, and says no until it answers and when it does not take it', async () => {
    const answers: Array<(takes: boolean) => void> = [];
    read.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const { result, rerender } = renderHook(({ url, slug }) => useWorkerTakesManualInput(url, slug), {
      initialProps: { url: 'https://worker.example', slug: 'lib' },
    });
    expect(result.current).toBe(false);
    expect(read).toHaveBeenCalledWith('https://worker.example', 'lib');
    // The session's link being typed does not ask the same Worker again.
    rerender({ url: 'https://worker.example', slug: 'librar' });
    rerender({ url: 'https://worker.example', slug: 'library' });
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => answers[0](true));
    expect(result.current).toBe(true);

    // Another Worker: the first one's answer does not stand for it.
    rerender({ url: 'https://older.example', slug: 'library' });
    expect(result.current).toBe(false);
    expect(read).toHaveBeenLastCalledWith('https://older.example', 'library');
    // A third Worker before the second answers: the second's late answer does not stand for it.
    rerender({ url: 'https://third.example', slug: 'library' });
    expect(read).toHaveBeenCalledTimes(3);
    await act(async () => answers[1](true));
    expect(result.current).toBe(false);
    await act(async () => answers[2](false));
    expect(result.current).toBe(false);

    // No Worker verified again: back to the one Create will deploy.
    rerender({ url: '', slug: 'library' });
    expect(result.current).toBe(true);
  });
});

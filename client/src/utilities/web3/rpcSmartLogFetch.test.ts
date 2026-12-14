import type { providers } from 'ethers';
import { createFetchLogsSmartWithProvider } from './rpcSmartLogFetch';

const scan = createFetchLogsSmartWithProvider({
  callWithRetry: async (read) => read(),
  INITIAL_DELAY_MS_DEFAULT: 0,
  DELAY_MULTIPLIER_DEFAULT: 1,
});
const split = () => Object.assign(new Error('Too many results'), { __ce_range_too_large: true });

describe('log scan checkpoints', () => {
  it.each([1, 2, 4])(
    'publishes only contiguous ranges after uneven splits at concurrency %i',
    async (maxConcurrency) => {
      const checkpoints: number[] = [];
      const provider = {
        getLogs: jest.fn(async ({ fromBlock, toBlock }: providers.Filter) => {
          if (fromBlock === 1 && Number(toBlock) > 2) throw split();
          return [];
        }),
      };
      await scan(provider, {}, 1, 8, 0, 10, {
        maxConcurrency,
        onLogs: ({ scanTo }) => checkpoints.push(Number(scanTo)),
      });
      expect(checkpoints).toEqual([2, 4, 8]);
      expect(provider.getLogs).toHaveBeenCalledTimes(5);
    },
  );

  it('never checkpoints past a failed range, so resuming at the checkpoint cannot skip logs', async () => {
    const checkpoints: number[] = [];
    const provider = {
      getLogs: async ({ fromBlock, toBlock }: providers.Filter) => {
        if (fromBlock === 1 && Number(toBlock) > 2) throw split();
        if (fromBlock === 3) throw new Error('Offline');
        return [];
      },
    };
    await expect(
      scan(provider, {}, 1, 8, 0, 10, {
        maxConcurrency: 1,
        onLogs: ({ scanTo }) => checkpoints.push(Number(scanTo)),
      }),
    ).rejects.toThrow('Offline');
    expect(checkpoints).toEqual([2]);
  });

  it('does not report a missing log response as a successfully scanned empty range', async () => {
    const onProgress = jest.fn();
    await expect(scan({}, {}, 1, 4, 0, 10, { onProgress })).rejects.toThrow(/logs/i);
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('does not repeat the RPC to split an error from the checkpoint callback', async () => {
    const getLogs = jest.fn(async () => []);
    const onLogs = jest.fn(async () => {
      throw split();
    });
    await expect(scan({ getLogs }, {}, 1, 8, 0, 10, { onLogs })).rejects.toThrow('Too many results');
    expect(getLogs).toHaveBeenCalledTimes(1);
    expect(onLogs).toHaveBeenCalledTimes(1);
  });
});

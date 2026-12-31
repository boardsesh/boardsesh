import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const serverClientMocks = vi.hoisted(() => ({
  cachedUserClimbPercentile: vi.fn(),
  cachedUserProfileStats: vi.fn(),
  cachedUserTicks: vi.fn(),
  serverUserProfileStats: vi.fn(),
  serverUserTicks: vi.fn(),
}));

vi.mock('@/app/lib/graphql/server-cached-client', () => serverClientMocks);

import { fetchProfileStatsData } from '../server-profile-stats';

beforeEach(() => {
  for (const mock of Object.values(serverClientMocks)) {
    mock.mockReset();
  }
  serverClientMocks.cachedUserProfileStats.mockResolvedValue(null);
  serverClientMocks.serverUserProfileStats.mockResolvedValue(null);
  serverClientMocks.cachedUserClimbPercentile.mockResolvedValue(null);
});

describe('fetchProfileStatsData', () => {
  it.each([false, true])('seeds aggregate data only (uncached %s)', async (skipCache) => {
    const expected = { totalDistinctClimbs: 1, layoutStats: [{ boardType: 'quantum', distinctClimbCount: 1 }] };
    const stats = skipCache ? serverClientMocks.serverUserProfileStats : serverClientMocks.cachedUserProfileStats;
    stats.mockResolvedValue(expected);
    const result = await fetchProfileStatsData('user-1', { skipCache });
    expect(stats).toHaveBeenCalledWith('user-1');
    expect(serverClientMocks.cachedUserTicks).not.toHaveBeenCalled();
    expect(serverClientMocks.serverUserTicks).not.toHaveBeenCalled();
    expect(result).toEqual({ initialProfileStats: expected, initialPercentile: null });
  });
});

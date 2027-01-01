import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

const serverClientMocks = vi.hoisted(() => ({
  cachedUserClimbPercentile: vi.fn(),
  cachedUserProfileStats: vi.fn(),
}));

vi.mock('@/app/lib/graphql/server-cached-client', () => serverClientMocks);

import { fetchProfileStatsData } from '../server-profile-stats';

beforeEach(() => {
  for (const mock of Object.values(serverClientMocks)) {
    mock.mockReset();
  }
  serverClientMocks.cachedUserProfileStats.mockResolvedValue(null);
  serverClientMocks.cachedUserClimbPercentile.mockResolvedValue(null);
});

describe('fetchProfileStatsData', () => {
  it('seeds aggregate data only', async () => {
    const expected = { totalDistinctClimbs: 1, layoutStats: [{ boardType: 'quantum', distinctClimbCount: 1 }] };
    serverClientMocks.cachedUserProfileStats.mockResolvedValue(expected);
    const result = await fetchProfileStatsData('user-1');
    expect(serverClientMocks.cachedUserProfileStats).toHaveBeenCalledWith('user-1');
    expect(serverClientMocks.cachedUserClimbPercentile).toHaveBeenCalledWith('user-1');
    expect(result).toEqual({ initialProfileStats: expected, initialPercentile: null });
  });
});

import { describe, expect, it, vi } from 'vite-plus/test';
import { getRobotsSprayWalls } from '../robots-spray-walls';

const unsafe = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/app/lib/db/db', () => ({ getPool: () => ({ unsafe }) }));

describe('robots spray wall visibility', () => {
  it('shares one bounded query but checks visibility again on the next request', async () => {
    unsafe.mockResolvedValueOnce([{ slug: 'garage' }]).mockResolvedValueOnce([]);
    const first = getRobotsSprayWalls();
    expect(getRobotsSprayWalls()).toBe(first);
    expect(await first).toEqual([{ sprayWallSlug: 'garage' }]);
    expect(await getRobotsSprayWalls()).toEqual([]);
    expect(unsafe).toHaveBeenCalledTimes(2);
    const [sql] = unsafe.mock.calls[0];
    expect(sql).toContain('"user_boards"."is_unlisted"');
    expect(sql).toContain('discovery_gym.is_listed');
    expect(sql).toContain('"spray_walls"."hidden_at" is null');
    expect(sql).toContain('exists (select');
    expect(sql).toContain('"board_climbs"."is_hidden"');
    expect(sql).toContain('limit');
  });

  it('rejects truncated lists and retries after failure', async () => {
    unsafe.mockResolvedValueOnce(Array(2501).fill({ slug: 'wall' })).mockResolvedValueOnce([]);
    await expect(getRobotsSprayWalls()).rejects.toThrow('Too many');
    expect(await getRobotsSprayWalls()).toEqual([]);
  });
});

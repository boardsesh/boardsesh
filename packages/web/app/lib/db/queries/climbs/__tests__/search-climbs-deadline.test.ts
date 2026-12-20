// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { ParsedBoardRouteParameters, SearchRequestPagination } from '@/app/lib/types';
import { DbReadTimeoutError, FRONT_DOOR_READ_DEADLINE_MS } from '@/app/lib/db/read-deadline';
import { cachedSearchClimbs } from '../search-climbs';

const search = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: (callback: unknown) => callback }));
vi.mock('@/app/lib/db/db', () => ({ getReadDb: () => ({}) }));
vi.mock('@boardsesh/db/queries', () => ({
  searchClimbs: search,
  mapSearchInputToParams: (input: unknown) => input,
}));

const board: ParsedBoardRouteParameters = {
  board_name: 'moonboard',
  layout_id: 2,
  size_id: 1,
  set_ids: [2, 3, 4],
  angle: 0,
};
const page = { page: 0, pageSize: 50, sortBy: 'ascents' } as SearchRequestPagination;
const loadPage = () => cachedSearchClimbs(board, page, true, undefined, { cacheable: true });

describe('public climb search deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    search.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('accounts for transaction wait and the previous query in the same budget', async () => {
    search.mockResolvedValue({ climbs: [], hasMore: false });
    const pending = loadPage();
    const budget = search.mock.calls[0][4];
    expect(budget('acquire')).toBe(FRONT_DOOR_READ_DEADLINE_MS);
    vi.advanceTimersByTime(350);
    expect(budget('setup')).toBe(FRONT_DOOR_READ_DEADLINE_MS - 350);
    vi.advanceTimersByTime(1200);
    expect(budget('acquire')).toBe(FRONT_DOOR_READ_DEADLINE_MS - 1550);
    await expect(pending).resolves.toEqual({ climbs: [], hasMore: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects on schedule and stops late work, with the timeout phase for the error log', async () => {
    search.mockReturnValue(new Promise(() => {}));
    const pending = loadPage();
    const budget = search.mock.calls[0][4];
    const timedOut = expect(pending).rejects.toMatchObject({
      code: 'DB_READ_TIMEOUT',
      searchPhase: 'acquire',
      searchTransaction: 2,
      searchPhaseMs: FRONT_DOOR_READ_DEADLINE_MS - 1500,
    });
    budget('acquire');
    budget('setup');
    budget('select');
    vi.advanceTimersByTime(1500);
    budget('acquire');
    await vi.advanceTimersByTimeAsync(FRONT_DOOR_READ_DEADLINE_MS - 1500);
    await timedOut;
    expect(() => budget('setup')).toThrow(DbReadTimeoutError);
  });
});

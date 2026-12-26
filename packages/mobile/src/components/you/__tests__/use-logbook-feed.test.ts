// @vitest-environment jsdom
import { DEFAULT_LOGBOOK_FILTERS, DEFAULT_LOGBOOK_SORT, logbookSortFor } from '@boardsesh/logbook';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type FeedCall = { userId: string | undefined; input: Record<string, unknown>; enabled: boolean | undefined };
type FeedResult = {
  data: { pages: unknown[] } | undefined;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: ReturnType<typeof vi.fn>;
  refetch: ReturnType<typeof vi.fn>;
};

const feeds = vi.hoisted(() => ({
  flatCalls: [] as FeedCall[],
  groupedCalls: [] as FeedCall[],
  flat: null as unknown as FeedResult,
  grouped: null as unknown as FeedResult,
}));
const flags = vi.hoisted(() => ({ groupingKill: undefined as boolean | undefined }));
const pending = vi.hoisted(() => ({ uuids: new Set<string>() }));

const tab = vi.hoisted(() => ({ focused: true }));
vi.mock('expo-router', () => {
  const navigation = { isFocused: () => tab.focused };
  return { useNavigation: () => navigation, useFocusEffect: () => {} };
});
const refreshed = vi.hoisted(() => vi.fn());
vi.mock('../../climb-videos/use-log-extras', () => ({ useRefreshLogExtras: () => refreshed }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useUserAscentsFeed: (userId: string | undefined, input: Record<string, unknown>, options?: { enabled?: boolean }) => {
    feeds.flatCalls.push({ userId, input, enabled: options?.enabled });
    return feeds.flat;
  },
  useUserGroupedAscentsFeed: (
    userId: string | undefined,
    input: Record<string, unknown>,
    options?: { enabled?: boolean },
  ) => {
    feeds.groupedCalls.push({ userId, input, enabled: options?.enabled });
    return feeds.grouped;
  },
}));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => (key === 'logbook-grouping-kill' ? flags.groupingKill : undefined),
}));
vi.mock('../../../providers/logbook-delete-provider', () => ({ usePendingLogbookDeletes: () => pending.uuids }));
vi.mock('../../../hooks/use-offline-query-state', () => ({
  useOfflineQueryState: () => ({ isOffline: false, isBlocked: false, reason: null }),
}));

import { useLogbookFeed, type UseLogbookFeedOptions } from '../use-logbook-feed';

const TODAY = new Date(2026, 5, 30);

function tick(uuid: string, climbedAt: string) {
  return {
    uuid,
    climbUuid: `climb-${uuid}`,
    status: 'send',
    attemptCount: 1,
    climbedAt,
    boardType: 'kilter',
    layoutId: 1,
    angle: 40,
    isMirror: false,
    boardDisplayName: 'Test Board',
  };
}

function groupedPage(...items: ReturnType<typeof tick>[]) {
  return {
    userGroupedAscentsFeed: {
      groups: items.map((item) => ({ key: item.uuid, climbUuid: item.climbUuid, date: '2026-06-15', items: [item] })),
      totalCount: items.length,
      hasMore: false,
    },
  };
}

function flatPage(totalCount: number, ...items: ReturnType<typeof tick>[]) {
  return { userAscentsFeed: { items, totalCount, hasMore: false } };
}

function feedResult(pages: unknown[]): FeedResult {
  return { data: { pages }, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn(), refetch: vi.fn() };
}

const BASE: UseLogbookFeedOptions = {
  userId: 'climber-1',
  filters: DEFAULT_LOGBOOK_FILTERS,
  sort: DEFAULT_LOGBOOK_SORT,
  name: '',
  today: TODAY,
  hydrated: true,
};

function renderFeed(overrides: Partial<UseLogbookFeedOptions> = {}) {
  return renderHook((props: UseLogbookFeedOptions) => useLogbookFeed(props), {
    initialProps: { ...BASE, ...overrides },
  });
}

beforeEach(() => {
  feeds.flatCalls = [];
  feeds.groupedCalls = [];
  feeds.grouped = feedResult([groupedPage(tick('grouped-1', '2026-06-15T14:00:00.000Z'))]);
  feeds.flat = feedResult([flatPage(42, tick('flat-1', '2026-06-15T14:00:00.000Z'))]);
  flags.groupingKill = undefined;
  pending.uuids = new Set();
  tab.focused = true;
});

describe('useLogbookFeed', () => {
  it('runs only the grouped feed on the Latest order, and neither until prefs hydrate', () => {
    const { result, rerender } = renderFeed({ hydrated: false });
    expect(feeds.groupedCalls.at(-1)?.enabled).toBe(false);
    expect(feeds.flatCalls.at(-1)?.enabled).toBe(false);

    rerender(BASE);
    expect(feeds.groupedCalls.at(-1)?.enabled).toBe(true);
    expect(feeds.flatCalls.at(-1)?.enabled).toBe(false);
    expect(result.current.entryRows.map((entry) => entry.uuid)).toEqual(['grouped-1']);
    // The date feed's total counts server groups, not the rows shown.
    expect(result.current.matchCount).toBeNull();
    expect(result.current.feed).toBe(feeds.grouped);
  });

  it('maps the committed filters, sort and name into both feeds’ variables', () => {
    renderFeed({
      filters: { ...DEFAULT_LOGBOOK_FILTERS, includeAttempts: false, minGrade: 12, benchmarkOnly: true },
      sort: logbookSortFor('grade', 'desc'),
      name: ' crimp ',
    });
    const expected = {
      statusMode: 'send',
      minDifficulty: 12,
      benchmarkOnly: true,
      climbName: 'crimp',
      sortBy: 'hardest',
      sortOrder: 'desc',
    };
    expect(feeds.flatCalls.at(-1)).toMatchObject({ userId: 'climber-1', input: expected, enabled: true });
    expect(feeds.groupedCalls.at(-1)).toMatchObject({ input: expected, enabled: false });
  });

  it('reads the flat feed and its entry total on a grade sort', () => {
    const { result } = renderFeed({ sort: logbookSortFor('grade', 'desc') });
    expect(result.current.entryRows.map((entry) => entry.uuid)).toEqual(['flat-1']);
    expect(result.current.listRows.some((row) => row.type === 'divider')).toBe(false);
    expect(result.current.matchCount).toBe(42);
    expect(result.current.feed).toBe(feeds.flat);
  });

  it('keeps an oldest-first date sort on the flat feed, under day dividers', () => {
    const { result } = renderFeed({ sort: logbookSortFor('date', 'asc') });
    expect(feeds.flatCalls.at(-1)?.enabled).toBe(true);
    expect(feeds.groupedCalls.at(-1)?.enabled).toBe(false);
    expect(result.current.listRows[0].type).toBe('divider');
  });

  it('falls back to the flat feed when the grouping kill switch is on', () => {
    flags.groupingKill = true;
    const { result } = renderFeed();
    expect(feeds.flatCalls.at(-1)?.enabled).toBe(true);
    expect(feeds.groupedCalls.at(-1)?.enabled).toBe(false);
    expect(result.current.entryRows.map((entry) => entry.uuid)).toEqual(['flat-1']);
    expect(result.current.listKey.startsWith('false|')).toBe(true);
  });

  it('leaves out ticks waiting out their Undo', () => {
    pending.uuids = new Set(['grouped-1']);
    const { result } = renderFeed();
    expect(result.current.entryRows).toEqual([]);
  });

  it('keeps rows, entries and handlers across a re-render with the same input', () => {
    const { result, rerender } = renderFeed();
    const first = result.current;
    rerender(BASE);
    expect(result.current.listRows).toBe(first.listRows);
    expect(result.current.entryRows).toBe(first.entryRows);
    expect(result.current.listKey).toBe(first.listKey);
    expect(result.current.loadMoreEntries).toBe(first.loadMoreEntries);
    expect(result.current.handleEndReached).toBe(first.handleEndReached);
  });

  it('names a new list when the feed input changes', () => {
    const { result, rerender } = renderFeed();
    const firstKey = result.current.listKey;
    rerender({ ...BASE, name: 'crimp' });
    expect(result.current.listKey).not.toBe(firstKey);
  });

  it('pages a swipe track on through the grouped feed, rebuilding rows the way the list does', async () => {
    feeds.grouped.hasNextPage = true;
    const firstPage = feeds.grouped.data?.pages[0];
    feeds.grouped.fetchNextPage.mockResolvedValueOnce({
      isError: false,
      hasNextPage: false,
      data: { pages: [firstPage, groupedPage(tick('grouped-2', '2026-06-01T14:00:00.000Z'))] },
    });
    const { result } = renderFeed();
    const loaded = await result.current.loadMoreEntries();
    expect(feeds.grouped.fetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });
    expect(loaded.rows.map((entry) => entry.uuid)).toEqual(['grouped-1', 'grouped-2']);
    expect(loaded.hasMore).toBe(false);
  });

  it('pages the flat feed on a grade sort, and fails the page when the feed does', async () => {
    feeds.flat.fetchNextPage
      .mockResolvedValueOnce({
        isError: false,
        hasNextPage: true,
        data: {
          pages: [flatPage(2, tick('flat-1', '2026-06-15T14:00:00.000Z'), tick('flat-2', '2026-06-14T14:00:00.000Z'))],
        },
      })
      .mockResolvedValueOnce({ isError: true, error: new Error('offline'), hasNextPage: true });
    const { result } = renderFeed({ sort: logbookSortFor('grade', 'desc') });
    const loaded = await result.current.loadMoreEntries();
    expect(loaded).toEqual({
      rows: [expect.objectContaining({ uuid: 'flat-1' }), expect.objectContaining({ uuid: 'flat-2' })],
      hasMore: true,
    });
    await expect(result.current.loadMoreEntries()).rejects.toThrow('offline');
    expect(feeds.grouped.fetchNextPage).not.toHaveBeenCalled();
  });

  it('asks for no page while another tab hides the list', () => {
    feeds.grouped.hasNextPage = true;
    const { result } = renderFeed();
    tab.focused = false;
    act(() => result.current.handleEndReached());
    expect(feeds.grouped.fetchNextPage).not.toHaveBeenCalled();
  });

  it('asks for the next page at the end of the list only when one waits and none is loading', () => {
    const { result, rerender } = renderFeed();
    act(() => result.current.handleEndReached());
    expect(feeds.grouped.fetchNextPage).not.toHaveBeenCalled();

    feeds.grouped = { ...feeds.grouped, hasNextPage: true, isFetchingNextPage: true };
    rerender(BASE);
    act(() => result.current.handleEndReached());
    expect(feeds.grouped.fetchNextPage).not.toHaveBeenCalled();

    feeds.grouped = { ...feeds.grouped, isFetchingNextPage: false };
    rerender(BASE);
    act(() => result.current.handleEndReached());
    expect(feeds.grouped.fetchNextPage).toHaveBeenCalledTimes(1);
    act(() => result.current.handleRefresh());
    // The videos on the logs come along, though they are asked for apart from the rows.
    expect(refreshed).toHaveBeenCalledTimes(1);
    act(() => result.current.handleRetry());
    expect(feeds.grouped.refetch).toHaveBeenCalledTimes(2);
  });
});

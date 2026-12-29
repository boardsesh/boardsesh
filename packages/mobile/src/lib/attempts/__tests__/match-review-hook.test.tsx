// @vitest-environment jsdom
import type { PropsWithChildren } from 'react';
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  BoardPresenceClientContext,
  BoardPresenceFeedContext,
  type BoardPresenceClient,
} from '@boardsesh/board-presence-react';
import type { Archive } from '../archive';
import type { ReviewClip } from '../review';
import { useReviewMatches } from '../use-review-matches';
import { ReviewWallCache } from '../match-wall-cache';
import { wallRetentionMs, wallSnapshot } from '../match-wall';

const sources = vi.hoisted(() => ({
  board: { uuid: 'wall', boardId: 12, boardType: 'kilter', layoutId: 8, angle: 40 },
  archive: null as Archive | null,
  offline: false,
  revision: 0,
  filedOutcomes: vi.fn(),
  readVideoTicksLocal: vi.fn(),
  pending: new Set<string>(),
  feed: vi.fn(),
}));

vi.mock('../../connectivity/use-connectivity', () => ({
  useConnectivityField: () => sources.offline,
  selectOfflineMode: () => sources.offline,
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => ({}) }));
vi.mock('../../../db/use-offline-schema-ready', () => ({ useOfflineSchemaReady: () => true }));
vi.mock('../../../db/queries/video-ticks-local', () => ({ readVideoTicksLocal: sources.readVideoTicksLocal }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => sources.offline }));
vi.mock('../../../providers/logbook-delete-provider', () => ({ usePendingLogbookDeletes: () => sources.pending }));
vi.mock('../../graphql/hooks/use-you-data', () => ({ useUserAscentsFeed: sources.feed }));
vi.mock('../../graphql/client', () => ({ getHttpClient: vi.fn() }));
vi.mock('../../graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: sources.board }) }));
vi.mock('../use-archive', () => ({ useArchive: () => sources.archive, useArchiveRevision: () => sources.revision }));

const now = Date.now();
const led = {
  climbUuid: 'tall',
  seq: 8,
  name: 'Tall Order',
  sentAt: new Date(now - 20_000).toISOString(),
  angle: 40,
  mirrored: true,
};
const clips: ReviewClip[] = Array.from({ length: 10 }, (_, index) => ({
  id: 'recording-' + index,
  filmedMs: now - index * 1000,
  addedAt: now,
  durationMs: 20_000,
  bytes: 5000,
  width: 720,
  height: 1280,
  project: null,
  outcome: null,
}));
const owner = () =>
  ({ key: 'key', owner: 'owner', current: () => true, filedOutcomes: sources.filedOutcomes }) as unknown as Archive;
const fetchHistoryPage = vi.fn();
const transport = { fetchHistoryPage } as unknown as BoardPresenceClient;

function wrapper() {
  const queries = new QueryClient();
  return function Providers({ children }: PropsWithChildren) {
    return (
      <QueryClientProvider client={queries}>
        <BoardPresenceClientContext.Provider value={{ client: transport, boardId: null }}>
          {children}
        </BoardPresenceClientContext.Provider>
      </QueryClientProvider>
    );
  };
}

function liveArchive() {
  const archive = owner();
  sources.archive = archive;
  const { unmount } = render(
    <BoardPresenceClientContext.Provider value={{ client: transport, boardId: 12, boardUuid: 'wall' }}>
      <BoardPresenceFeedContext.Provider value={{ history: [led], stats: null }}>
        <ReviewWallCache />
      </BoardPresenceFeedContext.Provider>
    </BoardPresenceClientContext.Provider>,
  );
  unmount();
  return archive;
}

beforeEach(() => {
  vi.resetAllMocks();
  sources.pending = new Set();
  sources.offline = false;
  sources.feed.mockReturnValue({ isLoading: false });
  sources.readVideoTicksLocal.mockResolvedValue([]);
  sources.filedOutcomes.mockResolvedValue(new Map());
  fetchHistoryPage.mockResolvedValue({ entries: [led] });
});
afterEach(cleanup);

describe('batch reads', () => {
  it('issues one backfill and logbook read, without recording metadata, across rerenders and edits', async () => {
    const archive = owner();
    const { result, rerender } = renderHook((batch: ReviewClip[]) => useReviewMatches(archive, batch), {
      initialProps: clips,
      wrapper: wrapper(),
    });
    await waitFor(() =>
      expect(result.current.matches.get(clips[0].id)?.suggested?.project.climbName).toBe('Tall Order'),
    );
    rerender(clips.slice(2));
    expect(fetchHistoryPage.mock.calls).toEqual([[12, { boardUuid: 'wall', limit: 100 }]]);
    expect(sources.readVideoTicksLocal).toHaveBeenCalledTimes(1);
    expect(sources.feed).toHaveBeenCalledWith('owner', { statusMode: 'both' }, { enabled: true, withSessions: true });
    expect(result.current.matches.size).toBe(8);
  });

  it('keeps a synced board ID on the matching local tick only, outside the filed project', async () => {
    const archive = owner();
    const row = {
      uuid: 'log',
      climbedAt: new Date(now).toISOString(),
      climbUuid: 'tall',
      climbName: 'Tall Order',
      boardType: 'kilter',
      layoutId: 8,
      angle: 40,
      isMirror: true,
      status: 'send',
    };
    const other = { ...row, uuid: 'edited', climbUuid: 'new' };
    const items = [
      { ...row, boardId: 19 },
      { ...row, uuid: 'edited', boardId: 30 },
    ];
    sources.feed.mockReturnValue({
      isLoading: false,
      data: { pages: [{ userAscentsFeed: { items, hasMore: false } }] },
    });
    sources.readVideoTicksLocal.mockResolvedValue([row, other]);
    fetchHistoryPage.mockResolvedValue({ entries: [] });
    const { result } = renderHook(() => useReviewMatches(archive, clips), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const match = result.current.matches.get(clips[0].id)!;
    expect(match.candidates.map(({ boardId }) => boardId)).toEqual([19, undefined]);
    expect(match.dayLogs?.[0].boardId).toBe(19);
    expect(match.session?.[0].boardId).toBe(19);
    expect(match.candidates[0].project).not.toHaveProperty('boardId');
  });

  it('calls no log the closest or the next when a closer one can be on a page that is not here', async () => {
    const hour = 60 * 60_000;
    const row = (uuid: string, at: number) => ({
      uuid,
      climbedAt: new Date(at).toISOString(),
      climbUuid: uuid,
      climbName: uuid,
      boardType: 'kilter',
      layoutId: 8,
      angle: 40,
      isMirror: false,
      sessionId: null,
      status: 'send',
    });
    fetchHistoryPage.mockResolvedValue({ entries: [] });
    sources.readVideoTicksLocal.mockResolvedValue(null);
    const first = now - 20 * hour;
    const items = [row('last', now), row('first', first)];
    const newest = (hasMore: boolean) => ({
      isLoading: false,
      data: { pages: [{ userAscentsFeed: { items, hasMore } }] },
    });
    const filmed = (id: string, filmedMs: number) => ({ ...clips[0], id, filmedMs });
    const batch = [
      filmed('long before', first - 3 * hour),
      filmed('before', first - hour / 2),
      filmed('after', first + 3 * hour),
    ];
    const archive = owner();
    const read = async () => {
      const { result, unmount } = renderHook(() => useReviewMatches(archive, batch), { wrapper: wrapper() });
      await waitFor(() => expect(result.current.loading).toBe(false));
      const { matches } = result.current;
      unmount();
      return batch.map(({ id }) => {
        const { next, nearest } = matches.get(id)!;
        return [next?.project.tickUuid, nearest?.project.tickUuid];
      });
    };
    sources.feed.mockReturnValue(newest(true));
    expect(await read()).toEqual([
      [undefined, undefined],
      [undefined, undefined],
      [undefined, 'first'],
    ]);
    sources.feed.mockReturnValue(newest(false));
    expect(await read()).toEqual([
      [undefined, 'first'],
      ['first', undefined],
      [undefined, 'first'],
    ]);
  });

  it('reuses a live display after leaving the wall offline without fetching at the gym', async () => {
    const archive = liveArchive();
    sources.offline = true;
    const { result } = renderHook(() => useReviewMatches(archive, clips), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.matches.get(clips[0].id)?.suggested?.project.isMirror).toBe(true);
    expect(fetchHistoryPage).not.toHaveBeenCalled();
    expect(sources.feed).toHaveBeenCalledWith('owner', { statusMode: 'both' }, { enabled: false, withSessions: true });
  });

  it('expires a cached display while review stays open offline', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(now);
      const archive = liveArchive();
      sources.offline = true;
      const { result, unmount } = renderHook(() => useReviewMatches(archive, clips), { wrapper: wrapper() });
      expect(result.current.matches.get(clips[0].id)?.suggested).not.toBeNull();
      act(() => {
        vi.advanceTimersByTime(wallRetentionMs);
      });
      expect(result.current.matches.get(clips[0].id)?.suggested).toBeNull();
      expect(wallSnapshot(archive).read()).toEqual([]);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('retires a cached display when the server withdraws board access', async () => {
    const archive = liveArchive();
    expect(wallSnapshot(archive).read()).toHaveLength(1);
    fetchHistoryPage.mockRejectedValue([{ extensions: { code: 'NOT_FOUND' } }]);
    const { result } = renderHook(() => useReviewMatches(archive, clips), { wrapper: wrapper() });
    await waitFor(() => expect(wallSnapshot(archive).read()).toHaveLength(0));
    expect(result.current.matches.get(clips[0].id)?.suggested).toBeNull();
  });

  it('stops proposing a send for the videos left behind once the send of that log is filed', async () => {
    const at = now + 60_000;
    sources.readVideoTicksLocal.mockResolvedValue([
      {
        uuid: 'tick',
        climbedAt: new Date(at).toISOString(),
        climbUuid: 'tall',
        climbName: 'Tall Order',
        boardType: 'kilter',
        layoutId: 8,
        angle: 40,
        isMirror: true,
        sessionId: 'session',
        status: 'send',
      },
    ]);
    const archive = owner();
    const { result, rerender } = renderHook((batch: ReviewClip[]) => useReviewMatches(archive, batch), {
      initialProps: clips,
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.outcomes.get(clips[0].id)?.outcome).toBe('send'));
    sources.filedOutcomes.mockResolvedValue(new Map([['tick', { send: clips[0].filmedMs }]]));
    sources.revision += 1;
    rerender(clips.slice(1));
    expect(result.current.outcomes.size).toBe(0);
    await waitFor(() => expect(result.current.outcomes.get(clips[1].id)?.outcome).toBe('try'));
  });

  it.each([0, 15_000])('never selects a take %i ms earlier on archive refresh or read failure', async (gap) => {
    sources.readVideoTicksLocal.mockResolvedValue([
      {
        uuid: 'tick',
        climbedAt: new Date(now + 60_000).toISOString(),
        status: 'flash',
        climbUuid: 'tall',
        climbName: 'Tall Order',
        boardType: 'kilter',
        layoutId: 8,
        angle: 40,
        isMirror: true,
        sessionId: 'session',
      },
    ]);
    const archive = owner();
    const copies = [
      { ...clips[0], filmedMs: now + gap, outcome: gap ? ('try' as const) : null },
      { ...clips[0], id: 'edit' },
    ];
    const { result, rerender } = renderHook((batch: ReviewClip[]) => useReviewMatches(archive, batch), {
      initialProps: copies,
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.outcomes.size).toBe(0);
    sources.filedOutcomes.mockRejectedValueOnce(new Error('Archive unavailable'));
    sources.revision += 1;
    rerender(copies.slice(1));
    expect(result.current.outcomes.size).toBe(0);
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.matches.get('edit')?.suggested?.project.tickUuid).toBe('tick');
    expect(result.current.outcomes.size).toBe(0);
    sources.filedOutcomes.mockResolvedValue(new Map([['tick', { attempts: new Set([now + gap]) }]]));
    sources.revision += 1;
    rerender(copies.slice(1));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.outcomes.size).toBe(0);
  });

  it('ignores an old wall request after the archive is retired', async () => {
    const archive = owner();
    let resolvePage: (page: { entries: (typeof led)[] }) => void;
    fetchHistoryPage.mockReturnValue(
      new Promise((resolve) => {
        resolvePage = resolve;
      }),
    );
    const { result, rerender } = renderHook(() => useReviewMatches(archive, clips), { wrapper: wrapper() });
    archive.current = () => false;
    resolvePage!({ entries: [led] });
    await Promise.resolve();
    rerender();
    expect(wallSnapshot(archive).read()).toEqual([]);
    expect(result.current.matches.size).toBe(0);
    expect(result.current.recent).toEqual([]);
  });
});

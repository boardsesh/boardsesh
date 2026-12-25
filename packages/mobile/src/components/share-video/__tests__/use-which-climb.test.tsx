// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { UserBoard } from '@boardsesh/shared-schema';

type FeedInput = Record<string, unknown> & {
  statusMode?: string;
  fromDate?: string;
  climbName?: string;
  offset: number;
  limit: number;
};
type SearchInput = {
  name: string;
  page: number;
  sizeId: number;
  setIds: string;
  boulders?: boolean;
  routes?: boolean;
};
const { server } = vi.hoisted(() => ({
  server: {
    logs: [] as AscentFeedItem[],
    feed: [] as FeedInput[],
    searched: [] as SearchInput[],
    boards: [] as UserBoard[],
    /** The list of them that the rest of the app asked for when it started. */
    known: null as UserBoard[] | null,
    /** What the phone still knows of them when there is no signal. */
    downloaded: [] as UserBoard[],
    /** Each of them holds up, or refuses, what is asked for. */
    onFeed: async (_input: FeedInput) => {},
    onSearch: async (_input: SearchInput) => {},
    onBoards: async () => {},
    climbs: (_input: SearchInput): { climbs: { uuid: string }[]; hasMore: boolean } => ({ climbs: [], hasMore: false }),
  },
}));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => null }));
vi.mock('../../../lib/graphql/hooks/use-session-artwork-request', () => ({
  useSessionArtworkRequest:
    () =>
    async (_document: string, { input }: { input: FeedInput }) => {
      server.feed.push(input);
      await server.onFeed(input);
      const { statusMode, fromDate, toDate, climbName, sortOrder, offset, limit } = input;
      const items = server.logs
        .filter(({ status }) => statusMode === 'both' || (status === 'attempt') === (statusMode === 'attempt'))
        .filter(({ climbedAt }) => fromDate === undefined || (climbedAt >= fromDate && climbedAt < String(toDate)))
        .filter(({ climbName: own }) => climbName === undefined || own.includes(climbName))
        .sort((one, other) => one.climbedAt.localeCompare(other.climbedAt) * (sortOrder === 'asc' ? 1 : -1));
      const hasMore = items.length > offset + limit;
      return { userAscentsFeed: { items: items.slice(offset, offset + limit), hasMore, totalCount: items.length } };
    },
}));
vi.mock('../../../lib/graphql/offline-request', () => ({
  offlineAwareRequest: async (_document: string, { input }: { input: SearchInput }) => {
    server.searched.push(input);
    await server.onSearch(input);
    return { searchClimbs: server.climbs(input) };
  },
}));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => 'alex' }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../lib/graphql/hooks', async () => {
  const { useQuery } = await import('@tanstack/react-query');
  const { myBoardsQueryKey } = await import('../../../lib/graphql/query-keys');
  const queryFn = async (limit = 20) => {
    await server.onBoards();
    if (limit > 50) {
      throw new Error('The server gives 50 at most');
    }
    return { boards: server.boards.slice(0, limit) };
  };
  return {
    useMyBoards: (input: { limit?: number } | undefined, { enabled }: { enabled: boolean }) =>
      useQuery({ queryKey: myBoardsQueryKey(input), queryFn: () => queryFn(input?.limit), enabled }),
  };
});
vi.mock('../../../settings/offline-boards', () => ({ useOfflineBoards: () => server.downloaded }));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null }) }));

import { myBoardsQueryKey } from '../../../lib/graphql/query-keys';
import { useWhichClimb } from '../use-which-climb';
import { board, CAVE, FILMED, GARAGE, sent, tried } from './logs-and-boards';

type Asked = { filmedMs?: number | null; name?: string; isOffline?: boolean };
function ask(first: Asked = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: 1, retryDelay: 1, networkMode: 'offlineFirst' } },
  });
  if (server.known) {
    client.setQueryData(myBoardsQueryKey(), { boards: server.known });
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result, rerender } = renderHook(
    ({ filmedMs = FILMED, name = '', isOffline = false }: Asked) => useWhichClimb(filmedMs, name, isOffline),
    { wrapper, initialProps: first },
  );
  return { result, rerender, keys: () => result.current.items.map(({ key }) => key) };
}

beforeEach(() => {
  Object.assign(server, {
    logs: [sent('morning', -6), sent('match', 1), sent('next', 3)],
    feed: [],
    searched: [],
    boards: [GARAGE, CAVE],
    known: null,
    downloaded: [],
    onFeed: async () => {},
    onSearch: async () => {},
    onBoards: async () => {},
    climbs: () => ({ climbs: [], hasMore: false }),
  });
});
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

describe('useWhichClimb', () => {
  it('has the climb logged closest to when it was filmed on top, and the others under it', async () => {
    const { result, keys } = ask();
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(keys()).toEqual(['closest', 'log:match', 'logbook', 'log:next', 'log:morning']);
  });

  it('offers what they only tried as well, on top and under it', async () => {
    server.logs = [tried('project', 0.2), sent('match', 1), tried('morning', -6)];
    const { result, keys } = ask();
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(keys()).toEqual(['closest', 'log:project', 'logbook', 'log:match', 'log:morning']);
  });

  it('takes a try from just before it was filmed over a send from later', async () => {
    server.logs = [tried('project', -0.2), sent('match', 1)];
    const { result, keys } = ask();
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(keys()).toEqual(['closest', 'log:project', 'logbook', 'log:match']);
  });

  it('goes on past a page that is all tries on a climb it already has', async () => {
    const tries = Array.from({ length: 40 }, (_none, hour) => tried(`try-${hour}`, -hour, { climbUuid: 'same' }));
    server.logs = [...tries, sent('older', -100)];
    const { result, keys } = ask({ filmedMs: null });
    await waitFor(() => expect(keys()).toEqual(['logbook', 'log:try-0']));
    const { items } = result.current;
    act(() => result.current.onEndReached());
    // No new row, but a new list: that is what makes FlashList ask for the page after it.
    await waitFor(() => expect(result.current.items).not.toBe(items));
    expect(keys()).toEqual(['logbook', 'log:try-0']);
    act(() => result.current.onEndReached());
    await waitFor(() => expect(keys()).toEqual(['logbook', 'log:try-0', 'log:older']));
    expect(server.feed.map(({ offset }) => offset)).toEqual([0, 20, 40]);
  });

  it('has a climb once that they tried and then sent, and shows the send', async () => {
    const on = { climbUuid: 'same' };
    server.logs = [tried('first', 0.1, on), tried('second', 0.3, on), sent('top', 0.5, on), sent('next', 3)];
    const { result, keys } = ask();
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(keys()).toEqual(['closest', 'log:top', 'logbook', 'log:next']);
  });

  it('claims no match, and looks for none, when the file does not say when it was filmed', async () => {
    const { result, keys } = ask({ filmedMs: null });
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(keys()).toEqual(['logbook', 'log:next', 'log:match', 'log:morning']);
    expect(server.feed.filter(({ fromDate }) => fromDate !== undefined)).toEqual([]);
  });

  it('shows nothing until the match is there, so no row moves under a finger', async () => {
    let answer = () => {};
    server.onFeed = ({ fromDate }) =>
      fromDate === undefined ? Promise.resolve() : new Promise((resolve) => (answer = resolve));
    const { result, keys } = ask();
    await waitFor(() => expect(server.feed).toHaveLength(3));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect([result.current.state, keys()]).toEqual(['loading', []]);
    answer();
  });

  it('goes on without a match when that could not be asked', async () => {
    server.onFeed = async ({ fromDate }) => {
      if (fromDate !== undefined) {
        throw new Error('What');
      }
    };
    const { result, keys } = ask();
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(keys()[0]).toBe('logbook');
  });

  it('does not say "nothing logged" when it could not ask', async () => {
    server.onFeed = async () => {
      throw new Error('What');
    };
    const { result } = ask({ filmedMs: null });
    await waitFor(() => expect(result.current.state).toBe('failed'));
    server.onFeed = async () => {};
    act(() => result.current.onRetry());
    await waitFor(() => expect(result.current.items).toHaveLength(4));
  });

  it('says the same without a signal, when the question waits instead of failing', async () => {
    onlineManager.setOnline(false);
    server.onFeed = async () => {
      throw new Error('No signal');
    };
    const { result } = ask({ filmedMs: null, isOffline: true });
    await waitFor(() => expect(result.current.state).toBe('failed'));
  });

  it('is ready with nothing in it for somebody who has logged nothing', async () => {
    server.logs = [];
    const { result, keys } = ask();
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(keys()).toEqual([]);
  });

  it('says that they need a board first when they have none, and logged nothing either', async () => {
    Object.assign(server, { logs: [], boards: [] });
    const { result, rerender } = ask();
    await waitFor(() => expect(result.current.state).toBe('no-boards'));
    rerender({ name: 'match' });
    await waitFor(() => expect(server.feed.at(-1)?.climbName).toBe('match'));
    await waitFor(() => expect(result.current.state).toBe('no-boards'));
    expect(server.searched).toEqual([]);
  });

  it('still has the logbook of somebody who has no board', async () => {
    server.boards = [];
    const { result } = ask();
    await waitFor(() => expect(result.current.items).toHaveLength(5));
    expect(result.current.state).toBe('ready');
  });

  describe('while they search', () => {
    const found = (uuids: string[], hasMore = false) => ({ climbs: uuids.map((uuid) => ({ uuid })), hasMore });

    it('has what they logged with that name, and then every board of theirs', async () => {
      server.climbs = ({ sizeId }) => found(sizeId === 7 ? ['climb-match', 'slab'] : ['roof']);
      const { result, keys } = ask({ name: 'match' });
      await waitFor(() => expect(keys()).toHaveLength(6));
      expect(result.current.state).toBe('ready');
      expect(keys()).toEqual([
        'logbook',
        'log:match',
        'board:kilter:1',
        'climb:kilter:1:slab',
        'board:tension:9',
        'climb:tension:9:roof',
      ]);
      // Routes too, which the Climbs list leaves out until somebody asks for them.
      expect(server.searched.map(({ name, page, boulders, routes }) => [name, page, boulders, routes])).toEqual([
        ['match', 0, true, true],
        ['match', 0, true, true],
      ]);
    });

    it('looks on the boards after the first 20 too, and not twice when the app knows those already', async () => {
      const gyms = Array.from({ length: 50 }, (_none, gym) => board(`Gym ${gym}`, { layoutId: 100 + gym }));
      Object.assign(server, { boards: gyms, known: gyms.slice(0, 20) });
      const { result } = ask({ name: 'slab' });
      await waitFor(() => expect(server.searched).toHaveLength(50));
      await waitFor(() => expect(result.current.state).toBe('ready'));
      expect(server.searched).toHaveLength(50);
    });

    it('finds a climb that they only tried under their own', async () => {
      server.logs = [tried('second', -1, { climbUuid: 'same', climbName: 'Roof' })];
      server.logs.push(tried('first', -30, { climbUuid: 'same', climbName: 'Roof' }));
      server.climbs = ({ sizeId }) => found(sizeId === 7 ? ['same', 'slab'] : []);
      const { keys } = ask({ name: 'Roof' });
      await waitFor(() => expect(keys()).toEqual(['logbook', 'log:second', 'board:kilter:1', 'climb:kilter:1:slab']));
    });

    it('gets more of one board when asked, and starts over for another name', async () => {
      server.climbs = ({ page, sizeId }) => (sizeId === 7 ? found([`kilter-${page}`], page === 0) : found([]));
      const { result, rerender, keys } = ask({ name: 'e' });
      await waitFor(() => expect(keys()).toContain('more:kilter:1'));
      act(() => result.current.onShowMore('kilter:1'));
      await waitFor(() => expect(keys()).toContain('climb:kilter:1:kilter-1'));
      expect(keys()).not.toContain('more:kilter:1');
      server.searched = [];
      rerender({ name: 'x' });
      await waitFor(() => expect(server.searched).toHaveLength(2));
      expect(server.searched.map(({ page }) => page)).toEqual([0, 0]);
    });

    it('gets more of their own logs a page at a time, so one on a board that they left can be reached', async () => {
      const laps = Array.from({ length: 45 }, (_none, day) => sent(`lap-${day}`, -24 * day, { climbName: 'Lap' }));
      server.logs = [...laps, sent('old-gym', -5000, { climbName: 'Lap', boardType: 'tension' })];
      server.boards = [GARAGE];
      server.climbs = () => found(['slab']);
      const { result, keys } = ask({ name: 'Lap' });
      const pages = () => server.feed.filter(({ climbName }) => climbName === 'Lap').map(({ offset }) => offset);
      await waitFor(() => expect(keys()).toContain('climb:kilter:1:slab'));
      // Between their own and the boards, and the end of the list doesn't ask for it by itself.
      expect(keys().slice(19, 23)).toEqual(['log:lap-18', 'log:lap-19', 'more:logbook', 'board:kilter:1']);
      act(() => result.current.onEndReached());
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
      expect(pages()).toEqual([0]);

      act(() => result.current.onShowMore(null));
      await waitFor(() => expect(keys()).toContain('log:lap-39'));
      expect([pages(), keys().includes('more:logbook')]).toEqual([[0, 20], true]);
      act(() => result.current.onShowMore(null));
      await waitFor(() => expect(keys()).toContain('log:old-gym'));
      expect([pages(), keys().includes('more:logbook')]).toEqual([[0, 20, 40], false]);
    });

    const ROOF = { climbName: 'Roof' };
    const tries = (length: number) =>
      Array.from({ length }, (_none, hour) => tried(`try-${hour}`, -hour, { ...ROOF, climbUuid: 'same' }));
    const pages = () => server.feed.filter(({ climbName }) => climbName === 'Roof').map(({ offset }) => offset);

    it('goes on past pages that are all tries on a climb it already has, until a tap brings one', async () => {
      server.logs = [...tries(60), sent('older', -100, ROOF)];
      const { result, keys } = ask({ name: 'Roof' });
      await waitFor(() => expect(keys()).toEqual(['logbook', 'log:try-0', 'more:logbook']));
      act(() => result.current.onShowMore(null));
      await waitFor(() => expect(keys()).toEqual(['logbook', 'log:try-0', 'log:older']));
      expect(pages()).toEqual([0, 20, 40, 60]);
    });

    it('stops after five such pages, and goes on from there with the next tap', async () => {
      server.logs = [...tries(150), sent('older', -200, ROOF)];
      const { result, keys } = ask({ name: 'Roof' });
      const row = () => result.current.items.find(({ key }) => key === 'more:logbook');
      await waitFor(() => expect(row()).toMatchObject({ isLoading: false }));
      act(() => result.current.onShowMore(null));
      await waitFor(() => expect(pages()).toHaveLength(6));
      await waitFor(() => expect(row()).toMatchObject({ isLoading: false }));
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
      expect(pages()).toEqual([0, 20, 40, 60, 80, 100]);
      act(() => result.current.onShowMore(null));
      await waitFor(() => expect(keys()).toEqual(['logbook', 'log:try-0', 'log:older']));
      expect(pages()).toEqual([0, 20, 40, 60, 80, 100, 120, 140]);
    });

    it('stops when a page does not come, and a tap asks for it again', async () => {
      server.logs = tries(50);
      let isDown = true;
      server.onFeed = ({ offset }) => (offset === 40 && isDown ? Promise.reject(new Error('down')) : Promise.resolve());
      const { result } = ask({ name: 'Roof' });
      const row = () => result.current.items.find(({ key }) => key === 'more:logbook');
      await waitFor(() => expect(row()).toMatchObject({ isLoading: false }));
      act(() => result.current.onShowMore(null));
      await waitFor(() => expect(pages().at(-1)).toBe(40));
      await waitFor(() => expect(row()).toMatchObject({ isLoading: false }));
      isDown = false;
      act(() => result.current.onShowMore(null));
      await waitFor(() => expect(row()).toBeUndefined());
    });

    it('shows on that row that a page is on its way, and asks for it once', async () => {
      let answer = () => {};
      server.logs = Array.from({ length: 25 }, (_none, day) => sent(`lap-${day}`, -24 * day));
      server.onFeed = ({ offset }) => (offset === 0 ? Promise.resolve() : new Promise((resolve) => (answer = resolve)));
      const { result } = ask({ name: 'lap' });
      const row = () => result.current.items.find(({ key }) => key === 'more:logbook');
      await waitFor(() => expect(row()).toMatchObject({ isLoading: false }));
      act(() => result.current.onShowMore(null));
      await waitFor(() => expect(row()).toMatchObject({ isLoading: true }));
      // The one at the end of the list is for the whole logbook.
      expect(result.current.isLoadingMore).toBe(false);
      act(() => result.current.onShowMore(null));
      expect(server.feed.filter(({ offset }) => offset === 20)).toHaveLength(1);
      answer();
      await waitFor(() => expect(row()).toBeUndefined());
    });

    it('does not say "no climb of that name" when a board could not be searched', async () => {
      server.logs = [];
      server.onSearch = async () => {
        throw new Error('What');
      };
      const { result } = ask({ name: 'match' });
      await waitFor(() => expect(result.current.state).toBe('failed'));
      server.onSearch = async () => {};
      server.climbs = () => found(['slab']);
      act(() => result.current.onRetry());
      await waitFor(() => expect(result.current.items.length).toBeGreaterThan(0));
    });

    it('does not say "no climb of that name" before it knows which boards they have', async () => {
      server.logs = [];
      let answer = () => {};
      server.onBoards = () => new Promise((resolve) => (answer = resolve));
      server.climbs = ({ sizeId }) => found(sizeId === 1 ? ['roof'] : []);
      const { result, keys } = ask({ name: 'roof' });
      await waitFor(() => expect(server.feed.some(({ climbName }) => climbName === 'roof')).toBe(true));
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
      expect(result.current.state).toBe('loading');
      answer();
      await waitFor(() => expect(keys()).toEqual(['board:tension:9', 'climb:tension:9:roof']));
    });

    it('does not say so either when it could not find that out, and asks again', async () => {
      server.logs = [];
      server.onBoards = async () => {
        throw new Error('What');
      };
      const { result, keys } = ask({ name: 'roof' });
      await waitFor(() => expect(result.current.state).toBe('failed'));
      server.onBoards = async () => {};
      server.climbs = ({ sizeId }) => found(sizeId === 1 ? ['roof'] : []);
      act(() => result.current.onRetry());
      await waitFor(() => expect(keys()).toEqual(['board:tension:9', 'climb:tension:9:roof']));
    });

    describe('without a signal', () => {
      beforeEach(() => {
        onlineManager.setOnline(false);
        // The app was started without one, so neither their logbook nor their boards ever came in.
        server.onFeed = async () => {
          throw new Error('No signal');
        };
        server.onBoards = async () => {
          throw new Error('No signal');
        };
        server.downloaded = [GARAGE, CAVE];
      });

      it('looks on every board they downloaded', async () => {
        server.climbs = ({ sizeId }) => found([sizeId === 7 ? 'slab' : 'roof']);
        const { keys } = ask({ name: 'o', isOffline: true });
        await waitFor(() =>
          expect(keys()).toEqual([
            'board:kilter:1:7',
            'climb:kilter:1:7:slab',
            'board:tension:9:1',
            'climb:tension:9:1:roof',
          ]),
        );
      });

      it('goes by the list that the app got before the signal went, for what it says about those boards', async () => {
        // Two boards of one downloaded size, with other holds on them. Only one of them was kept for offline.
        server.known = [GARAGE, board('Gym', { setIds: '1,27' })];
        server.downloaded = [GARAGE];
        ask({ name: 'o', isOffline: true });
        await waitFor(() => expect(server.searched.at(-1)?.setIds).toBe('1,20,27'));
      });

      it('has an answer when none of those has it, and nothing to try again', async () => {
        const { result } = ask({ name: 'nowhere', isOffline: true });
        await waitFor(() => expect(result.current.state).toBe('ready'));
        expect(server.searched).toHaveLength(2);
        expect(result.current.items).toEqual([]);
      });
    });

    it('gets more of one board while another keeps failing, and asks that one again', async () => {
      server.onSearch = ({ sizeId }) => (sizeId === 1 ? Promise.reject(new Error('down')) : Promise.resolve());
      server.climbs = ({ page }) => found([`kilter-${page}`], page === 0);
      const { result, keys } = ask({ name: 'e' });
      const askedOfCave = () => server.searched.filter(({ sizeId }) => sizeId === 1).length;
      await waitFor(() => expect(keys()).toContain('more:kilter:1'));
      await waitFor(() => expect(askedOfCave()).toBe(2));
      act(() => result.current.onShowMore('kilter:1'));
      await waitFor(() => expect(keys()).toContain('climb:kilter:1:kilter-1'));
      await waitFor(() => expect(askedOfCave()).toBe(4));
    });

    it('asks for a page of a board that did not come again, and not for the one after it', async () => {
      server.onSearch = ({ sizeId, page }) =>
        sizeId === 7 && page === 1 ? Promise.reject(new Error('down')) : Promise.resolve();
      server.climbs = ({ page, sizeId }) => (sizeId === 7 ? found([`kilter-${page}`], page < 2) : found([]));
      const { result, keys } = ask({ name: 'e' });
      await waitFor(() => expect(keys()).toContain('more:kilter:1'));
      const pages = () => server.searched.filter(({ sizeId }) => sizeId === 7).map(({ page }) => page);
      act(() => result.current.onShowMore('kilter:1'));
      await waitFor(() => expect(pages()).toEqual([0, 1, 1]));
      server.onSearch = async () => {};
      await act(async () => {});
      act(() => result.current.onShowMore('kilter:1'));
      await waitFor(() => expect(keys()).toContain('climb:kilter:1:kilter-1'));
      expect(pages()).toEqual([0, 1, 1, 1]);
    });

    it('shows what one board has when another could not be searched', async () => {
      server.onSearch = async ({ sizeId }) => {
        if (sizeId === 7) {
          throw new Error('What');
        }
      };
      server.climbs = () => found(['roof']);
      const { result, keys } = ask({ name: 'roof' });
      await waitFor(() => expect(result.current.state).toBe('ready'));
      expect(keys()).toEqual(['board:tension:9', 'climb:tension:9:roof']);
    });
  });
});

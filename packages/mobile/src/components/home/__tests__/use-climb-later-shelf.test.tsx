// @vitest-environment jsdom
//
// What Home's Climb later shelf (#6002) reads and when: over the real saves
// store, the real SQLite read and the real list hook. What the section draws and
// does is in `home-climb-later-section.test.tsx`.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import type { GetSmartPlaylistInput } from '@boardsesh/graphql/operations/playlists';
import { markUserDataComplete, runMigrations, stampLocalUserId, TABLE_INVALIDATE_KEYS } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { PlaylistsAdapterProvider, useSmartPlaylist, type PlaylistsAdapter } from '@boardsesh/playlists-react';
import type { Climb } from '@boardsesh/queue';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  getDatabase: vi.fn(),
  logbook: { ticks: [] as unknown[] | undefined, isLoading: false },
  viewer: 'viewer',
  isFocused: true,
  activeBoard: null as Record<string, unknown> | null,
  isBoardPending: false,
}));

vi.mock('expo-router', () => ({ useIsFocused: () => mocks.isFocused, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../db', () => ({ getDatabaseHandle: mocks.getDatabase }));
vi.mock('../use-activity-ticks', () => ({ useActivityTicksRead: () => mocks.logbook }));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({ userId: enabled ? mocks.viewer : undefined, isLoading: false }),
}));
vi.mock('../../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => false }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useOfflineDownloadsEnabled: () => true }));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({
    data: mocks.isBoardPending ? undefined : mocks.activeBoard,
    isPending: mocks.isBoardPending,
  }),
}));

import { STORY_BOARDS } from '../../../dev/fixtures/boards';
import { toQueueClimbs } from '../../../lib/climb-types';
import { activeBoardListInput } from '../../../lib/playlists/active-board-input';
import { useClimbLaterShelf } from '../use-climb-later-shelf';

const HOMEWALL = STORY_BOARDS['kilter-homewall-7x10'];
const climbOf = (fixture: typeof HOMEWALL, index = 0): Climb => ({
  ...toQueueClimbs(fixture.climbs)[index],
  boardType: fixture.board.boardName,
  layoutId: fixture.board.layoutId,
});
const [homewall, otherHomewall] = [climbOf(HOMEWALL), climbOf(HOMEWALL, 1)];
const tension = climbOf(STORY_BOARDS['tension-2-mirror']);
const moonboard = climbOf(STORY_BOARDS['moonboard-2024']);
const names: Record<string, string> = {
  [homewall.uuid]: 'homewall',
  [otherHomewall.uuid]: 'other homewall',
  [tension.uuid]: 'tension',
  [moonboard.uuid]: 'moonboard',
};

const savedAt = (order: number) => new Date(Date.UTC(2026, 11, 1) - order * 60_000).toISOString();
/** Saved in this order, newest first. */
const hold = (...climbs: (Climb & { canonicalUuid?: string })[]) => {
  const saves = climbs.map(({ boardType, uuid, canonicalUuid }, order): ClimbLaterSave => ({
    boardType: boardType ?? '',
    climbUuid: uuid,
    angle: 25,
    isMirror: false,
    savedAt: savedAt(order),
    ...(canonicalUuid ? { canonicalUuid } : {}),
  }));
  act(() => climbLaterStore.replaceAll(saves, climbLaterStore.getWriteStamp(), []));
};

let db: TestSqliteDb;
const onPhone = (...climbs: Climb[]) =>
  Promise.all(
    climbs.map((climb) =>
      db.runAsync(
        `INSERT INTO board_climbs (uuid, board_type, layout_id, name, setter_username, user_id, is_draft, is_listed, is_hidden,
           retired_by_reset, frames, frames_count, compatible_size_ids)
         VALUES (?, ?, ?, ?, 'setter', 'setter', 0, 1, 0, 0, ?, 1, NULL)`,
        [climb.uuid, climb.boardType ?? '', climb.layoutId ?? 0, climb.name, climb.frames],
      ),
    ),
  );

let client: QueryClient;
const wrapper = ({ children }: { children?: ReactNode }) =>
  createElement(
    QueryClientProvider,
    { client },
    createElement(
      PlaylistsAdapterProvider,
      { value: { executeGraphQL: mocks.request, recents: {} } as unknown as PlaylistsAdapter, children: null },
      children,
    ),
  );
function show(projectsShow = true) {
  const { result, rerender } = renderHook(() => useClimbLaterShelf({ projectsShow }), { wrapper });
  return {
    rerender,
    row: (index = 0) => result.current?.rows[index],
    rows: () => result.current?.rows.map(({ climb }) => names[climb.uuid] ?? climb.uuid) ?? null,
  };
}
/** The list as its screen asks for it. */
const showList = (viewer = 'viewer') =>
  renderHook(
    () =>
      useSmartPlaylist({
        smartPlaylistType: 'CLIMB_LATER',
        userId: viewer,
        view: undefined,
        activeBoardInput: activeBoardListInput(mocks.activeBoard as Parameters<typeof activeBoardListInput>[0]),
      }),
    { wrapper },
  );
const PAGE = 20;
const serverLists = (climbs: readonly Climb[], answer: Promise<void> = Promise.resolve()) =>
  mocks.request.mockImplementation(async (_document: string, { input }: { input: GetSmartPlaylistInput }) => {
    await answer;
    const from = (input.page ?? 0) * PAGE;
    const page = climbs.slice(from, from + PAGE);
    return {
      smartPlaylist: { meta: {}, climbs: page, totalCount: climbs.length, hasMore: from + PAGE < climbs.length },
    };
  });
const askedPages = () =>
  mocks.request.mock.calls.map(([, variables]) => (variables as { input: GetSmartPlaylistInput }).input.page);
const markListStale = () =>
  act(async () => await client.invalidateQueries({ queryKey: ['smartPlaylist', 'CLIMB_LATER'] }));
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));
const turnBoardTo = (angle: number) => {
  mocks.activeBoard = { ...mocks.activeBoard, angle };
};
/** An answer that waits until it is let go. */
function later() {
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release: () => act(async () => release()) };
}

beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
  await markUserDataComplete(db);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  climbLaterStore.reset();
  mocks.getDatabase.mockReset().mockImplementation(() => db);
  mocks.request.mockReset().mockRejectedValue(new Error('no signal'));
  mocks.logbook = { ticks: [], isLoading: false };
  mocks.viewer = 'viewer';
  mocks.isFocused = true;
  mocks.isBoardPending = false;
  mocks.activeBoard = { boardType: HOMEWALL.board.boardName, ...HOMEWALL.board };
});
afterEach(() => {
  cleanup();
  client.clear();
  climbLaterStore.reset();
  onlineManager.setOnline(true);
  db.close();
});

describe('what Home asks the server', () => {
  const many = Array.from({ length: 60 }, (_, index) => ({ ...tension, uuid: `saved-${index}` }));
  /** The list, opened and scrolled to its third page, then left. */
  const scrollThroughList = async () => {
    const { result, unmount } = showList();
    await waitFor(() => expect(result.current.allClimbs).toHaveLength(20));
    await act(async () => void (await result.current.query.fetchNextPage()));
    await act(async () => void (await result.current.query.fetchNextPage()));
    await waitFor(() => expect(result.current.allClimbs).toHaveLength(60));
    mocks.request.mockClear();
    return unmount;
  };

  it('is nothing when the list’s cached pages have the climbs, also once they are stale', async () => {
    serverLists(many);
    hold(...many);
    (await scrollThroughList())();
    const { rows } = show();
    await waitFor(() => expect(rows()).toEqual(['saved-0', 'saved-1', 'saved-2']));
    await markListStale();
    await settle();
    expect(askedPages()).toEqual([]);
    expect(rows()).toEqual(['saved-0', 'saved-1', 'saved-2']);
  });

  it('is one page for a climb neither the phone nor three stale pages have', async () => {
    serverLists(many);
    hold(...many);
    (await scrollThroughList())();
    const { rows } = show();
    await waitFor(() => expect(rows()).toHaveLength(3));
    serverLists([moonboard, ...many]);
    hold(moonboard, ...many);
    await markListStale();
    await waitFor(() => expect(rows()).toEqual(['moonboard', 'saved-0', 'saved-1']));
    await settle();
    expect(askedPages()).toEqual([0]);
  });

  it('is nothing while the list is open on another tab: it reads itself, and keeps its pages', async () => {
    serverLists(many);
    hold(...many);
    await scrollThroughList();
    // Open for a while: its pages are old enough to be read again.
    const listKey = { queryKey: ['smartPlaylist', 'CLIMB_LATER'] };
    act(() => void client.setQueriesData(listKey, (pages: unknown) => pages, { updatedAt: 1 }));
    const { rows } = show();
    serverLists([moonboard, ...many]);
    hold(moonboard, ...many);
    await settle();
    expect(askedPages()).toEqual([]);
    await markListStale();
    await waitFor(() => expect(rows()).toEqual(['moonboard', 'saved-0', 'saved-1']));
    // The three are the open list's own.
    expect(askedPages()).toEqual([0, 1, 2]);
  });

  it('is one page when the list on another tab failed: it does not try again by itself', async () => {
    showList();
    await waitFor(() => expect(mocks.request).toHaveBeenCalled());
    await settle();
    mocks.request.mockClear();
    serverLists([tension]);
    hold(tension);
    const { rows } = show();
    await waitFor(() => expect(rows()).toEqual(['tension']));
    expect(askedPages()).toEqual([0]);
  });

  it('is what See all opens on: the same entry, already loaded', async () => {
    serverLists([tension]);
    hold(tension);
    const { rows } = show();
    await waitFor(() => expect(rows()).toEqual(['tension']));
    const { result } = showList();
    expect(result.current.allClimbs.map(({ uuid }) => uuid)).toEqual([tension.uuid]);
    await settle();
    expect(askedPages()).toEqual([0]);
  });

  it('is asked again at the next visit after it failed, and not after it answered', async () => {
    hold(tension);
    const { rows, rerender } = show();
    await waitFor(() => expect(rows()).toEqual([]));
    const visitAgain = async () => {
      mocks.isFocused = false;
      rerender();
      mocks.isFocused = true;
      rerender();
      await settle();
    };
    // The server no longer lists it.
    serverLists([]);
    await visitAgain();
    expect(askedPages()).toEqual([0, 0]);
    expect(rows()).toBeNull();
    await visitAgain();
    expect(askedPages()).toEqual([0, 0]);
  });
});

describe('while an answer is on its way', () => {
  it('the rows wait for a newer climb, and one from further down does not stand in for it', async () => {
    await onPhone(homewall, otherHomewall, moonboard);
    const answer = later();
    serverLists([tension], answer.wait);
    hold(tension, homewall, otherHomewall, moonboard);
    const { rows } = show();
    await waitFor(() => expect(mocks.request).toHaveBeenCalled());
    expect(rows()).toEqual(['homewall', 'other homewall']);
    await answer.release();
    await waitFor(() => expect(rows()).toEqual(['tension', 'homewall', 'other homewall']));
  });

  it('the rows wait for a list on another tab that is reading its pages again', async () => {
    await onPhone(homewall, otherHomewall, moonboard);
    const open = [homewall, otherHomewall, moonboard];
    serverLists(open);
    const { result } = showList();
    await waitFor(() => expect(result.current.allClimbs).toHaveLength(3));
    const answer = later();
    serverLists([tension, ...open], answer.wait);
    // Not awaited: the list is still reading.
    act(() => void client.invalidateQueries({ queryKey: ['smartPlaylist', 'CLIMB_LATER'] }));
    hold(tension, ...open);
    const { rows } = show();
    await settle();
    expect(rows()).toEqual(['homewall', 'other homewall']);
    await answer.release();
    await waitFor(() => expect(rows()).toEqual(['tension', 'homewall', 'other homewall']));
  });

  it.each([false, true])(
    'climbs from further down stand in while a retry waits for the signal (board turned and back: %s)',
    async (isTurned) => {
      // As the app's own client: a request goes out whatever the signal, and its retry waits.
      client = new QueryClient({
        defaultOptions: { queries: { retry: 2, retryDelay: 0, networkMode: 'offlineFirst' } },
      });
      await onPhone(homewall, otherHomewall, moonboard);
      hold(tension, homewall, otherHomewall, moonboard);
      onlineManager.setOnline(false);
      const { rows, rerender } = show();
      await waitFor(() => expect(rows()).toEqual(['homewall', 'other homewall', 'moonboard']));
      expect(askedPages()).toEqual([0]);
      // Turning the board cancels the request that waits. It never answered.
      for (const angle of isTurned ? [45, 40] : []) {
        turnBoardTo(angle);
        rerender();
        await settle();
      }
      serverLists([tension]);
      act(() => onlineManager.setOnline(true));
      await waitFor(() => expect(rows()).toEqual(['tension', 'homewall', 'other homewall']));
    },
  );

  it('the rows stay when the climber turns their board, and then follow it', async () => {
    await onPhone(homewall, otherHomewall, moonboard);
    serverLists([tension]);
    hold(tension, homewall, otherHomewall, moonboard);
    const { rows, row, rerender } = show();
    const three = ['tension', 'homewall', 'other homewall'];
    await waitFor(() => expect(rows()).toEqual(three));

    const answer = later();
    serverLists([tension], answer.wait);
    turnBoardTo(45);
    rerender();
    expect(rows()).toEqual(three);
    // On their own board: at its angle, with the grade marked as the old one's.
    expect(row(1)).toMatchObject({ board: { angle: 45 }, climb: { angle: 45 } });
    await settle();
    expect(rows()).toEqual(three);
    await answer.release();
    await settle();
    expect(rows()).toEqual(three);
  });

  it.each([
    ['fails', () => mocks.request.mockRejectedValue(new Error('no signal'))],
    [
      'comes from this phone, which lacks the climb',
      () =>
        mocks.request.mockResolvedValue({
          smartPlaylist: { meta: {}, climbs: [], totalCount: 0, hasMore: false, notOnPhoneCount: 1 },
        }),
    ],
  ])('the rows stay when the answer for the new angle %s', async (_name, answer) => {
    serverLists([tension]);
    hold(tension);
    const { rows, rerender } = show();
    await waitFor(() => expect(rows()).toEqual(['tension']));
    answer();
    turnBoardTo(45);
    rerender();
    expect(rows()).toEqual(['tension']);
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
    await settle();
    expect(rows()).toEqual(['tension']);
  });

  it('a climb goes when the answer for the new angle no longer has it', async () => {
    serverLists([tension]);
    hold(tension);
    const { rows, rerender } = show();
    await waitFor(() => expect(rows()).toEqual(['tension']));
    serverLists([]);
    turnBoardTo(45);
    rerender();
    await waitFor(() => expect(rows()).toBeNull());
  });

  it('another account never sees the rows of the one before', async () => {
    await onPhone(homewall);
    serverLists([tension]);
    hold(tension, homewall);
    const { rows, rerender } = show();
    await waitFor(() => expect(rows()).toEqual(['tension', 'homewall']));
    // Both saved the same climbs. Neither the phone nor the server has answered for the second.
    mocks.request.mockReturnValue(new Promise(() => {}));
    mocks.getDatabase.mockReturnValue(null);
    mocks.viewer = 'someone else';
    rerender();
    expect(rows()).toBeNull();
    await settle();
    expect(rows()).toBeNull();
  });

  it('nothing is read before the climber’s board is known', async () => {
    await onPhone(homewall);
    hold(homewall, tension);
    mocks.isBoardPending = true;
    const { rows, rerender } = show();
    await settle();
    expect(rows()).toBeNull();
    expect(mocks.getDatabase).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
    mocks.isBoardPending = false;
    rerender();
    await waitFor(() => expect(rows()).toEqual(['homewall']));
  });
});

describe('beside the projects', () => {
  const attempt = {
    boardType: 'kilter',
    climbUuid: homewall.uuid,
    status: 'attempt',
    climbedAt: savedAt(1),
    attemptCount: 2,
    angle: 40,
  };

  it('waits for the logbook, so no project shows here first', async () => {
    await onPhone(homewall, otherHomewall);
    hold(homewall, otherHomewall);
    mocks.logbook = { ticks: undefined, isLoading: true };
    const { rows, rerender } = show();
    await settle();
    expect(rows()).toBeNull();
    mocks.logbook = { ticks: [attempt], isLoading: false };
    rerender();
    await waitFor(() => expect(rows()).toEqual(['other homewall']));
  });

  it('goes ahead when the logbook cannot answer', async () => {
    await onPhone(homewall);
    hold(homewall);
    mocks.logbook = { ticks: undefined, isLoading: false };
    const { rows } = show();
    await waitFor(() => expect(rows()).toEqual(['homewall']));
  });

  it('knows a project by the climb it is a duplicate of', async () => {
    await onPhone(homewall, otherHomewall);
    hold({ ...homewall, uuid: 'duplicate', canonicalUuid: homewall.uuid }, otherHomewall);
    const { rows } = show();
    // Drawn as the climb the list shows for it.
    await waitFor(() => expect(rows()).toEqual(['homewall', 'other homewall']));
    cleanup();
    mocks.logbook = { ticks: [attempt], isLoading: false };
    const besideProject = show();
    await waitFor(() => expect(besideProject.rows()).toEqual(['other homewall']));
    expect(mocks.request).not.toHaveBeenCalled();
  });
});

describe('this phone’s copy of the climbs', () => {
  it('is read with no signal, at the angle of the climber’s own board', async () => {
    await onPhone(homewall);
    hold(homewall);
    onlineManager.setOnline(false);
    const { rows, row } = show();
    await waitFor(() => expect(rows()).toEqual(['homewall']));
    // Saved at 25. Their board is at 40.
    expect(row()).toMatchObject({ savedAngle: 25, board: { angle: 40 }, climb: { angle: 40 } });
  });

  it.each(['board_climbs', 'board_climb_stats', 'board_climb_grades'])(
    'is read again when %s changes',
    async (table) => {
      await onPhone(homewall);
      hold(homewall);
      const { rows, row } = show();
      await waitFor(() => expect(rows()).toEqual(['homewall']));
      await db.runAsync('UPDATE board_climbs SET name = ? WHERE uuid = ?', ['Renamed', homewall.uuid]);
      await act(async () => {
        await Promise.all(TABLE_INVALIDATE_KEYS[table].map((queryKey) => client.invalidateQueries({ queryKey })));
      });
      await waitFor(() => expect(row()?.climb.name).toBe('Renamed'));
    },
  );

  it('is asked for again at the next visit when it could not answer', async () => {
    await onPhone(homewall);
    hold(homewall);
    mocks.getDatabase.mockReturnValue(null);
    const { rows, rerender } = show();
    await waitFor(() => expect(rows()).toEqual([]));
    mocks.getDatabase.mockImplementation(() => db);
    mocks.isFocused = false;
    rerender();
    mocks.isFocused = true;
    rerender();
    await waitFor(() => expect(rows()).toEqual(['homewall']));
  });
});

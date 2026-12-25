// @vitest-environment jsdom
//
// The shelf's hook with the real store, rule and phone record. Only the list's
// query, the screen's focus and the app state are stood in for.

import { useEffect, useSyncExternalStore } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import type { UserBoard } from '@boardsesh/shared-schema';

const MINUTE = 60_000;
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    userId: 'ana' as string | null,
    isAuthenticated: true,
    offline: false,
    focused: true,
    focusListeners: listeners,
    appState: null as ((state: string) => void) | null,
    /** What the list answers per board type; a missing one is still loading. */
    fits: new Map<string, string[]>(),
    failed: false,
    requested: [] as string[],
    track: vi.fn(),
    showToast: vi.fn(),
  };
});

vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mocks.appState = listener;
      return { remove: () => (mocks.appState = null) };
    },
  },
}));
vi.mock('expo-router', () => {
  const useIsFocused = () =>
    useSyncExternalStore(
      (listener) => {
        mocks.focusListeners.add(listener);
        return () => mocks.focusListeners.delete(listener);
      },
      () => mocks.focused,
    );
  return {
    useIsFocused,
    useFocusEffect: (effect: () => void | (() => void)) => {
      const focused = useIsFocused();
      useEffect(() => (focused ? effect() : undefined), [effect, focused]);
    },
  };
});
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('react-native-mmkv', () => ({ createMMKV: vi.fn() }));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: mocks.isAuthenticated, isLoading: false }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('../../../components/gym-page/gym-page-view-model', () => ({
  isGymViewerResolved: (loading: boolean, signedIn: boolean, viewerId: string | undefined) =>
    !loading && (!signedIn || viewerId !== undefined),
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({ track: mocks.track }));
vi.mock('../../use-is-offline', () => ({ useIsOffline: () => mocks.offline }));
vi.mock('../../use-viewer-user-id', () => ({ useViewerUserId: () => mocks.userId }));
vi.mock('@boardsesh/playlists-react', () => {
  const cached = new Map<string, unknown>();
  return {
    useSmartPlaylist: ({
      tokenLoading,
      userId,
      activeBoardInput,
    }: {
      tokenLoading: boolean;
      userId: string;
      activeBoardInput?: { activeBoardName: string; activeLayoutId: number; activeAngle: number };
    }) => {
      const boardName = activeBoardInput?.activeBoardName ?? '';
      const key = `${userId}|${boardName}|${activeBoardInput?.activeAngle}`;
      if (!tokenLoading && mocks.requested.at(-1) !== key) {
        mocks.requested.push(key);
      }
      const uuids = tokenLoading ? undefined : mocks.fits.get(boardName);
      const cacheKey = `${key}|${uuids?.join()}`;
      if (uuids && !cached.has(cacheKey)) {
        const layoutId = activeBoardInput?.activeLayoutId;
        const climbs = uuids.map((uuid) => ({ uuid, name: uuid, frames: '', boardType: boardName, layoutId }));
        cached.set(cacheKey, { pages: [{ climbs, totalCount: uuids.length, hasMore: false }] });
      }
      return {
        query: { data: cached.get(cacheKey), isError: mocks.failed, isPlaceholderData: false },
      };
    },
  };
});

const { readClimbLaterShelf, resetClimbLaterShelfForTests, setClimbLaterShelfHidden } =
  await import('../../../lib/climb-later/climb-later-shelf-state');
const { CLIMB_LATER_ANSWER_MS, CLIMB_LATER_LANDING_MS, useClimbsClimbLater } =
  await import('../use-climbs-climb-later');

const kilter = { boardType: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', angle: 40 } as UserBoard;
const tension = { boardType: 'tension', layoutId: 10, sizeId: 6, setIds: '12', angle: 30 } as UserBoard;

function save(climbUuid: string, savedAt: number, extra: Partial<ClimbLaterSave> = {}): ClimbLaterSave {
  return {
    boardType: 'kilter',
    climbUuid,
    angle: 40,
    isMirror: false,
    savedAt: new Date(savedAt).toISOString(),
    ...extra,
  };
}

const hold = (...saves: ClimbLaterSave[]) =>
  act(() => climbLaterStore.replaceAll(saves, climbLaterStore.getWriteStamp()));
const setFocus = (focused: boolean) =>
  act(() => {
    mocks.focused = focused;
    for (const listener of mocks.focusListeners) {
      listener();
    }
  });
const setAppState = (...states: string[]) => act(() => states.forEach((state) => mocks.appState?.(state)));
const pass = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

type Props = { board: UserBoard | null; climbCount: number; name: string; first: number };

function openClimbs(props: Partial<Props> = {}) {
  let current: Props = { board: kilter, climbCount: 20, name: '', first: 0, ...props };
  const visibleRowsStore = { getFirst: () => current.first };
  const view = renderHook(
    ({ board, climbCount, name }: Props) => useClimbsClimbLater(board, climbCount, { name, visibleRowsStore }),
    { initialProps: current },
  );
  return {
    get shelf() {
      return view.result.current;
    },
    change: (next: Partial<Props>) => {
      current = { ...current, ...next };
      view.rerender(current);
    },
    /** Half the shelf is on screen. */
    see: () => act(() => view.result.current.onSeen()),
    close: view.unmount,
  };
}

const shownEvents = () => mocks.track.mock.calls.filter(([name]) => name === 'Climb Later Shelf Shown');

describe('useClimbsClimbLater', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(at(25, 10));
    const values = new Map<string, string>();
    resetClimbLaterShelfForTests({
      getString: (key) => values.get(key),
      set: (key, value) => void (typeof value === 'string' && values.set(key, value)),
    });
    mocks.fits.set('kilter', ['old']);
    hold(save('old', at(24, 18)));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
    climbLaterStore.reset();
    mocks.fits.clear();
    mocks.requested.length = 0;
    Object.assign(mocks, { userId: 'ana', isAuthenticated: true, offline: false, focused: true, failed: false });
  });

  it('shows once a day: seen, still there for the visit, gone after it, back tomorrow', () => {
    const climbs = openClimbs();
    expect(climbs.shelf).toMatchObject({ visible: true, pending: false, awaitingSight: true });
    climbs.see();
    expect(climbs.shelf).toMatchObject({ visible: true, awaitingSight: false });
    expect(shownEvents()).toEqual([['Climb Later Shelf Shown', { climbs: 1 }]]);

    setFocus(false);
    pass(29 * MINUTE);
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);

    setFocus(false);
    pass(31 * MINUTE);
    setFocus(true);
    expect(climbs.shelf).toMatchObject({ visible: false, pending: false });

    setFocus(false);
    vi.setSystemTime(at(26, 9));
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);
    climbs.see();
    expect(shownEvents()).toHaveLength(2);
  });

  it('does not use up the day until half of it has been on screen', () => {
    const climbs = openClimbs();
    setFocus(false);
    pass(5 * 60 * MINUTE);
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);
    expect(readClimbLaterShelf('ana').shownDay).toBeNull();
  });

  it('never takes it away for time while the climber is on Climbs, and counts from when they leave', () => {
    const climbs = openClimbs();
    climbs.see();
    pass(2 * 60 * MINUTE);
    expect(climbs.shelf.visible).toBe(true);
    setFocus(false);
    pass(20 * MINUTE);
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);
  });

  it('keeps a visit past midnight from using up the day after', () => {
    vi.setSystemTime(at(25, 23, 50));
    const climbs = openClimbs();
    climbs.see();
    setFocus(false);
    vi.setSystemTime(at(26, 0, 10));
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);
    setFocus(false);
    expect(readClimbLaterShelf('ana')).toMatchObject({ shownDay: '2026-12-25', lastSeenAt: at(26, 0, 10) });
    expect(shownEvents()).toHaveLength(1);
    vi.setSystemTime(at(26, 18));
    setFocus(true);
    expect(climbs.shelf.visible).toBe(true);
  });

  it('goes on after the app was killed within the half hour, and counts one showing', () => {
    const before = openClimbs();
    before.see();
    before.close();
    pass(10 * MINUTE);
    const after = openClimbs();
    expect(after.shelf.visible).toBe(true);
    after.see();
    expect(shownEvents()).toHaveLength(1);
  });

  describe('leaving the app', () => {
    it('judges again on the way back from the background, not after a glance at Control Center', () => {
      const climbs = openClimbs();
      climbs.see();
      setAppState('inactive');
      pass(40 * MINUTE);
      setAppState('active');
      expect(climbs.shelf.visible).toBe(true);
      setAppState('inactive', 'background');
      pass(40 * MINUTE);
      setAppState('active');
      expect(climbs.shelf.visible).toBe(false);
    });

    it('does not take the inactive moment on the way back for a visit', () => {
      const climbs = openClimbs();
      climbs.see();
      setAppState('inactive', 'background');
      pass(5 * 60 * MINUTE);
      setAppState('inactive', 'active');
      expect(climbs.shelf.visible).toBe(false);
    });
  });

  describe('switching boards', () => {
    beforeEach(() => {
      hold(save('old', at(24, 18)), save('other', at(24, 17), { boardType: 'tension' }));
    });

    it('draws nothing where nothing fits, and is back on switching back', () => {
      mocks.fits.set('tension', []);
      const climbs = openClimbs();
      climbs.see();
      climbs.change({ board: tension });
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
      pass(5 * MINUTE);
      climbs.change({ board: kilter });
      expect(climbs.shelf.visible).toBe(true);
      expect(shownEvents()).toHaveLength(1);
    });

    it('counts a long spell on the first board as part of the visit', () => {
      mocks.fits.set('tension', ['other']);
      const climbs = openClimbs();
      climbs.see();
      pass(60 * MINUTE);
      climbs.change({ board: tension });
      expect(climbs.shelf.visible).toBe(true);
      expect(climbs.shelf.fitting?.climbs.map((climb) => climb.uuid)).toEqual(['other']);
    });

    it('does not use the day when nothing fits', () => {
      mocks.fits.set('tension', []);
      const climbs = openClimbs({ board: tension });
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
      expect(readClimbLaterShelf('ana')).toEqual({ hidden: false, shownDay: null, lastSeenAt: null });
      climbs.change({ board: kilter });
      expect(climbs.shelf.visible).toBe(true);
    });

    it('keeps the cards up while another angle of the same board is read', () => {
      const climbs = openClimbs();
      climbs.see();
      mocks.fits.delete('kilter');
      climbs.change({ board: { ...kilter, angle: 45 } });
      expect(climbs.shelf.visible).toBe(true);
      expect(climbs.shelf.fitting?.angle).toBe(40);
      mocks.fits.set('kilter', ['old']);
      climbs.change({});
      expect(climbs.shelf.fitting?.angle).toBe(45);
    });
  });

  describe('saving climbs', () => {
    it('stays away after a first save, until half an hour has passed and Climbs is opened again', () => {
      hold();
      const climbs = openClimbs();
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
      expect(mocks.requested).toEqual([]);

      setFocus(false);
      mocks.fits.set('kilter', ['fresh']);
      hold(save('fresh', at(25, 10)));
      pass(MINUTE);
      setFocus(true);
      expect(climbs.shelf.visible).toBe(false);
      pass(40 * MINUTE);
      expect(climbs.shelf.visible).toBe(false);
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf.visible).toBe(true);
    });

    it('puts a new save in front while it is up', () => {
      const climbs = openClimbs();
      climbs.see();
      mocks.fits.set('kilter', ['fresh', 'old']);
      hold(save('fresh', at(25, 10)), save('old', at(24, 18)));
      climbs.change({});
      expect(climbs.shelf.fitting?.climbs.map((climb) => climb.uuid)).toEqual(['fresh', 'old']);
    });

    it('does not come back for a new save once used, emptied or hidden', () => {
      const climbs = openClimbs();
      climbs.see();
      mocks.fits.set('kilter', []);
      climbs.change({});
      expect(climbs.shelf.visible).toBe(false);
      mocks.fits.set('kilter', ['fresh']);
      hold(save('fresh', at(25, 10)));
      climbs.change({});
      expect(climbs.shelf.visible).toBe(false);
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf.visible).toBe(false);

      act(() => setClimbLaterShelfHidden('ana', true));
      vi.setSystemTime(at(27, 10));
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
    });

    it('shows a climb the way it was saved, also when a duplicate of it was', () => {
      mocks.fits.set('tension', ['listed']);
      hold(save('tapped', at(24, 18), { boardType: 'tension', canonicalUuid: 'listed', isMirror: true }));
      expect(openClimbs({ board: tension }).shelf).toMatchObject({
        visible: true,
        fitting: { climbs: [{ uuid: 'listed', mirrored: true }] },
      });
    });
  });

  describe('hiding', () => {
    it('hides it on every board, lets the next prompt in, and Undo brings it straight back', () => {
      const climbs = openClimbs();
      climbs.see();
      act(() => climbs.shelf.onHide());
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
      expect(mocks.track).toHaveBeenLastCalledWith('Climb Later Shelf Tapped', { target: 'hide', position: null });
      const [message, , , undo] = mocks.showToast.mock.calls[0];
      expect(message).toBe('climbLater.shelf.hiddenToast');
      act(() => void undo.onPress());
      expect(climbs.shelf.visible).toBe(true);
      expect(shownEvents()).toHaveLength(1);
    });

    it('stays hidden on other days and boards', () => {
      const climbs = openClimbs();
      act(() => climbs.shelf.onHide());
      setFocus(false);
      vi.setSystemTime(at(28, 10));
      climbs.change({ board: tension });
      setFocus(true);
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
    });
  });

  describe('two accounts on one phone', () => {
    it('gives each its own day and its own ✕', () => {
      const climbs = openClimbs();
      climbs.see();
      act(() => climbs.shelf.onHide());
      mocks.userId = 'ben';
      climbs.change({});
      expect(climbs.shelf.visible).toBe(true);
      climbs.see();
      expect(shownEvents()).toHaveLength(2);
      mocks.userId = 'ana';
      climbs.change({});
      expect(climbs.shelf.visible).toBe(false);
    });

    it('is nothing to a signed-out climber', () => {
      mocks.isAuthenticated = false;
      expect(openClimbs().shelf).toMatchObject({ visible: false, pending: false });
      expect(mocks.requested).toEqual([]);
    });
  });

  describe('landing', () => {
    it('comes in with the rows or just after, and otherwise waits for the next visit to Climbs', () => {
      mocks.fits.delete('kilter');
      const climbs = openClimbs({ climbCount: 0 });
      expect(climbs.shelf).toMatchObject({ visible: false, pending: true });
      pass(2000);
      climbs.change({ climbCount: 20 });
      pass(CLIMB_LATER_LANDING_MS - 1);
      expect(climbs.shelf.pending).toBe(true);
      pass(1);
      expect(climbs.shelf.pending).toBe(false);
      mocks.fits.set('kilter', ['old']);
      climbs.change({});
      expect(climbs.shelf.visible).toBe(false);
      setFocus(false);
      setFocus(true);
      expect(climbs.shelf.visible).toBe(true);
    });

    it('never lands above rows the climber has scrolled', () => {
      mocks.fits.delete('kilter');
      const climbs = openClimbs({ first: 4 });
      mocks.fits.set('kilter', ['old']);
      climbs.change({});
      expect(climbs.shelf).toMatchObject({ visible: false, pending: false });
    });

    it('lets the other prompts through when the read fails or never answers', () => {
      mocks.fits.delete('kilter');
      const climbs = openClimbs({ climbCount: 0 });
      mocks.failed = true;
      climbs.change({});
      expect(climbs.shelf.pending).toBe(false);
      climbs.close();
      mocks.failed = false;
      const again = openClimbs({ climbCount: 0 });
      expect(again.shelf.pending).toBe(true);
      pass(CLIMB_LATER_ANSWER_MS);
      expect(again.shelf.pending).toBe(false);
    });
  });

  it('waits for the saves to load, and holds the other prompts until then', () => {
    climbLaterStore.reset();
    const climbs = openClimbs({ climbCount: 0 });
    expect(climbs.shelf).toMatchObject({ visible: false, pending: true });
    hold(save('old', at(24, 18)));
    expect(climbs.shelf).toMatchObject({ visible: true, pending: false });
  });

  it('steps aside for a name in search and keeps the other prompts waiting', () => {
    const climbs = openClimbs();
    climbs.see();
    climbs.change({ name: 'crimp' });
    expect(climbs.shelf).toMatchObject({ visible: false, pending: true });
    climbs.change({ name: '' });
    expect(climbs.shelf.visible).toBe(true);
  });
});

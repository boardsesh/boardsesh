// The shelf's hook with the real store, rule and phone record. Only the list's
// query, the screen's focus and the app state are stood in for. Shared by the
// hook's test files: import it before anything that loads the hook.

import { useEffect, useSyncExternalStore } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import type { UserBoard } from '@boardsesh/shared-schema';

export const MINUTE = 60_000;
export const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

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

const { resetClimbLaterShelfForTests } = await import('../../../lib/climb-later/climb-later-shelf-state');
const { useClimbsClimbLater } = await import('../use-climbs-climb-later');

export const kilter = { boardType: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', angle: 40 } as UserBoard;
export const tension = { boardType: 'tension', layoutId: 10, sizeId: 6, setIds: '12', angle: 30 } as UserBoard;

export function save(climbUuid: string, savedAt: number, extra: Partial<ClimbLaterSave> = {}): ClimbLaterSave {
  return {
    boardType: 'kilter',
    climbUuid,
    angle: 40,
    isMirror: false,
    savedAt: new Date(savedAt).toISOString(),
    ...extra,
  };
}

export const hold = (...saves: ClimbLaterSave[]) =>
  act(() => climbLaterStore.replaceAll(saves, climbLaterStore.getWriteStamp()));
export const setFocus = (focused: boolean) =>
  act(() => {
    mocks.focused = focused;
    for (const listener of mocks.focusListeners) {
      listener();
    }
  });
export const setAppState = (...states: string[]) => act(() => states.forEach((state) => mocks.appState?.(state)));
export const pass = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

type Props = { board: UserBoard | null; climbCount: number; name: string; atTop: boolean };

export function openClimbs(props: Partial<Props> = {}) {
  let current: Props = { board: kilter, climbCount: 20, name: '', atTop: true, ...props };
  const isAtTop = () => current.atTop;
  /** What each render told the other prompts. */
  const pendings: boolean[] = [];
  const view = renderHook(
    ({ board, climbCount, name }: Props) => {
      const shelf = useClimbsClimbLater(board, climbCount, { name, isAtTop });
      pendings.push(shelf.pending);
      return shelf;
    },
    { initialProps: current },
  );
  return {
    pendings,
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

export const shownEvents = () => mocks.track.mock.calls.filter(([name]) => name === 'Climb Later Shelf Shown');

/** One climb saved yesterday, which fits the Kilter board. */
export function setUpShelf(): void {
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
}

export { mocks };

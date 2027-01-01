// @vitest-environment jsdom
//
// The gym finder's selection hook on its own: opening a gym from a row or a
// pin, the camera following it, the map mounting, and what a pick does (a
// board becomes active through the shared bind; closing goes back or to the
// tab the climber came from).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { Gym, UserBoard } from '@boardsesh/shared-schema';
import type { Coords, LocationStatus } from '../../../lib/use-device-location';
import type { FinderGym } from '../gym-list-rows';
import type { GymFinderRoute } from '../use-gym-finder-picks';

type ActivateOptions = { source?: 'onboarding'; returnTo: string; onBound?: unknown };
type AnalyticsOptions = { fromOnboarding: boolean; fromNoBoard?: boolean; surface?: string; returnTo: string };

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  back: vi.fn(),
  dismissTo: vi.fn(),
  canGoBack: vi.fn(() => true),
}));
const bindMock = vi.hoisted(() => vi.fn((): Promise<void> => Promise.resolve()));
const trackMock = vi.hoisted(() => vi.fn());
const captured = vi.hoisted(() => ({
  activateOptions: null as ActivateOptions | null,
  analyticsOptions: null as AnalyticsOptions | null,
  roster: { data: undefined as UserBoard[] | undefined, isPending: true },
  rosterGymUuids: [] as (string | null)[],
}));

vi.mock('expo-router', () => ({ useRouter: () => routerMock }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useGym: (gymUuid: string | null) => ({ data: gymUuid ? ({ uuid: gymUuid, canClaim: true } as Gym) : undefined }),
}));
vi.mock('../../../lib/graphql/hooks/use-gym-boards', () => ({
  useGymBoards: (gymUuid: string | null) => {
    captured.rosterGymUuids.push(gymUuid);
    return captured.roster;
  },
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null, isError: false }) }));
vi.mock('../../../lib/boards/use-activate-board', () => ({
  useActivateBoard: (options: ActivateOptions) => {
    captured.activateOptions = options;
    return bindMock;
  },
}));
vi.mock('../../../lib/boards/use-board-picker-analytics', () => ({
  useBoardPickerAnalytics: (options: AnalyticsOptions) => {
    captured.analyticsOptions = options;
    return vi.fn();
  },
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({ track: trackMock }));

const { useGymFinderSelection } = await import('../use-gym-finder-selection');

const LONDON = { latitude: 51.5074, longitude: -0.1278 };
const CRUX = {
  uuid: 'crux',
  name: 'Crux',
  latitude: 51.52,
  longitude: -0.13,
  boardTypes: ['kilter'],
} as unknown as FinderGym;
const ARCH = {
  uuid: 'arch',
  name: 'The Arch',
  latitude: 51.49,
  longitude: -0.06,
  boardTypes: [],
} as unknown as FinderGym;
const KILTER_WALL = { uuid: 'wall-1', boardType: 'kilter', layoutId: 1, sizeId: 10 } as unknown as UserBoard;
const TENSION_WALL = { uuid: 'wall-2', boardType: 'tension', layoutId: 9, sizeId: 1 } as unknown as UserBoard;
const NO_FILTER = {};

const camera = { setCenter: vi.fn(), showWorld: vi.fn() };
const expectCameraSettle = vi.fn();
const holdView = vi.fn();
const hasMovedCamera = vi.fn(() => false);
const noteMapLoaded = vi.fn();
const revealRow = vi.fn();

type Props = {
  route?: GymFinderRoute;
  coords?: Coords | null;
  status?: LocationStatus;
  openWithoutFix?: boolean;
  center?: Coords | null;
  viewCenter?: Coords | null;
  committedFilter?: { boardTypes?: ('kilter' | 'tension')[] };
};

function renderSelection(initial: Props = {}) {
  const hook = renderHook(
    ({
      route = {},
      coords = LONDON,
      status = 'granted',
      openWithoutFix = false,
      center,
      viewCenter = null,
      committedFilter = NO_FILTER,
    }: Props) =>
      useGymFinderSelection({
        revealRow,
        mapAvailableOnOpen: true,
        route,
        location: { coords, status },
        openWithoutFix,
        data: {
          center: center === undefined ? (viewCenter ?? coords) : center,
          viewCenter,
          gyms: [CRUX, ARCH],
          committedFilter,
          expectCameraSettle,
          holdView,
          hasMovedCamera,
          noteMapLoaded,
          searchingEverywhere: false,
        },
      }),
    { initialProps: initial },
  );
  hook.result.current.mapRef.current = camera;
  return hook;
}

const pickEvents = () =>
  trackMock.mock.calls.filter(([name]) => name === 'Gym Finder Gym Picked').map(([, properties]) => properties);

beforeEach(() => {
  vi.clearAllMocks();
  routerMock.canGoBack.mockReturnValue(true);
  hasMovedCamera.mockReturnValue(false);
  captured.activateOptions = null;
  captured.analyticsOptions = null;
  captured.roster = { data: undefined, isPending: true };
  captured.rosterGymUuids = [];
});

describe('useGymFinderSelection', () => {
  it('makes a picked board active through the shared bind, from the map section', () => {
    const { result } = renderSelection({ route: { source: 'onboarding', returnTo: '/(tabs)/home' } });
    act(() => result.current.activate(KILTER_WALL));
    expect(bindMock).toHaveBeenCalledWith(KILTER_WALL, { pickSource: 'gym_finder', section: 'map' });
    expect(captured.activateOptions).toMatchObject({ source: 'onboarding', returnTo: '/(tabs)/home' });
    expect(captured.analyticsOptions).toMatchObject({ fromOnboarding: true, surface: 'gym_finder' });
  });

  it('counts a picker-opened map as the picker surface', () => {
    renderSelection({ route: { from: 'picker', source: 'no_board' } });
    expect(captured.activateOptions?.source).toBeUndefined();
    expect(captured.analyticsOptions).toMatchObject({ surface: 'gym_finder_from_picker', fromNoBoard: true });
  });

  it('closes back, or to the tab it came from when there is nothing to go back to', () => {
    const { result } = renderSelection({ route: { returnTo: '/(tabs)/home' } });
    act(() => result.current.closeScreen());
    expect(routerMock.back).toHaveBeenCalledTimes(1);

    routerMock.canGoBack.mockReturnValue(false);
    act(() => result.current.closeScreen());
    expect(routerMock.dismissTo).toHaveBeenCalledWith('/(tabs)/home');
  });

  it('opens a tapped gym row, flies the camera to it, and counts the pick once', () => {
    const { result } = renderSelection();
    act(() => result.current.onPressGym(CRUX));
    const crux = { latitude: 51.52, longitude: -0.13 };
    expect(result.current.expandedGymUuid).toBe('crux');
    expect(result.current.selectedId).toBe('crux');
    expect(expectCameraSettle).toHaveBeenCalledWith(crux);
    expect(camera.setCenter).toHaveBeenCalledWith(crux);
    expect(result.current.expandedGymDetail).toMatchObject({ uuid: 'crux' });

    // A second tap folds it away: not a pick.
    act(() => result.current.onPressGym(CRUX));
    expect(result.current.expandedGymUuid).toBeNull();
    expect(result.current.selectedId).toBe('crux');
    expect(pickEvents()).toEqual([{ surface: 'gyms_map', section: 'list' }]);
  });

  it('opens a tapped pin and brings its row into view', () => {
    const { result } = renderSelection();
    act(() => result.current.onMarkerPress('arch'));
    expect(result.current.expandedGymUuid).toBe('arch');
    expect(revealRow).toHaveBeenCalledWith('gym:arch');
    expect(pickEvents()).toEqual([{ surface: 'gyms_map', section: 'map_pin' }]);

    // A pin no longer in the list only selects.
    act(() => result.current.onMarkerPress('gone'));
    expect(result.current.selectedId).toBe('gone');
    expect(result.current.expandedGymUuid).toBe('arch');
    expect(revealRow).toHaveBeenCalledTimes(1);
  });

  it('reads the open gym only, and shows its boards through the chips on screen', () => {
    const { result, rerender } = renderSelection();
    expect(captured.rosterGymUuids.every((gymUuid) => gymUuid === null)).toBe(true);
    expect(result.current.expandedGymRosterPending).toBe(false);

    act(() => result.current.openGym('crux'));
    expect(result.current.selectedId).toBe('crux');
    expect(result.current.expandedGymRosterPending).toBe(true);

    captured.roster = { data: [KILTER_WALL, TENSION_WALL], isPending: false };
    rerender({ committedFilter: { boardTypes: ['tension'] } });
    expect(result.current.expandedGymRoster).toEqual([TENSION_WALL]);

    act(() => result.current.clearSelection());
    expect(result.current.expandedGymUuid).toBeNull();
    expect(result.current.selectedId).toBeNull();
  });

  it('opens a gym page and the gym editor in its own stack, carrying the return tab', () => {
    const { result } = renderSelection({ route: { returnTo: '/(tabs)/home' } });
    act(() => result.current.onOpenGym(CRUX));
    expect(routerMock.push).toHaveBeenLastCalledWith({
      pathname: '/gyms/[gym]',
      params: { gym: 'crux', returnTo: '/(tabs)/home' },
    });
    act(() => result.current.onEditBoard(KILTER_WALL));
    expect(routerMock.push).toHaveBeenLastCalledWith({ pathname: '/boards/edit', params: { boardUuid: 'wall-1' } });
  });

  it('presents the claim sheet for a gym once it has mounted, and forgets it on close', () => {
    const { result } = renderSelection();
    const present = vi.fn();
    result.current.claimSheetRef.current = { present } as unknown as NonNullable<
      typeof result.current.claimSheetRef.current
    >;
    act(() => result.current.onClaimGym({ uuid: 'crux' } as Gym));
    expect(result.current.claimTargetGym).toMatchObject({ uuid: 'crux' });
    expect(present).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith('Gym Claim CTA Clicked', expect.objectContaining({ gymUuid: 'crux' }));

    act(() => result.current.onClaimSheetClosed());
    expect(result.current.claimTargetGym).toBeNull();
  });

  it('mounts the map once there is somewhere to look, then flies to a fix that arrives late', () => {
    const { result, rerender } = renderSelection({ coords: null, status: 'loading' });
    expect(result.current.showMap).toBe(false);

    // Location off: the map opens on the world.
    rerender({ coords: null, status: 'denied' });
    expect(result.current.showMap).toBe(true);
    result.current.mapRef.current = camera;

    rerender({ coords: LONDON, status: 'granted' });
    expect(camera.setCenter).toHaveBeenCalledWith(LONDON);
    expect(expectCameraSettle).toHaveBeenCalledWith(LONDON);
  });

  it('opens on the world while a slow fix is on its way, then flies to it', () => {
    const { result, rerender } = renderSelection({ coords: null, status: 'loading', openWithoutFix: true });
    expect(result.current.showMap).toBe(true);
    expect(camera.setCenter).not.toHaveBeenCalled();

    rerender({ coords: LONDON, status: 'granted' });
    expect(camera.setCenter).toHaveBeenCalledExactlyOnceWith(LONDON);
  });

  it('follows the fix only when it lands far from the position the map opened on', () => {
    const { result, rerender } = renderSelection({ status: 'loading' });
    expect(result.current.showMap).toBe(true);
    rerender({ coords: { latitude: 51.51, longitude: -0.12 } });
    expect(camera.setCenter).not.toHaveBeenCalled();

    const brighton = { latitude: 50.8225, longitude: -0.1372 };
    rerender({ coords: brighton });
    expect(camera.setCenter).toHaveBeenCalledExactlyOnceWith(brighton);
  });

  it('leaves the camera on a picked gym when the fix lands', () => {
    const { result, rerender } = renderSelection({ status: 'loading' });
    act(() => result.current.onPressGym(CRUX));
    camera.setCenter.mockClear();
    rerender({ coords: { latitude: 50.8225, longitude: -0.1372 } });
    expect(camera.setCenter).not.toHaveBeenCalled();
  });

  it('does not fly to a late fix once a search has chosen a view', () => {
    const atlanta = { latitude: 33.749, longitude: -84.388 };
    const { rerender, result } = renderSelection({ coords: null, status: 'denied' });
    result.current.mapRef.current = camera;
    rerender({ coords: null, status: 'denied', viewCenter: atlanta });
    rerender({ coords: LONDON, status: 'granted', viewCenter: atlanta });
    expect(camera.setCenter).not.toHaveBeenCalled();
  });

  it('backs out to the world without tracking a target', () => {
    const { result } = renderSelection();
    act(() => result.current.showWorld());
    expect(expectCameraSettle).toHaveBeenCalledWith(null);
    expect(camera.showWorld).toHaveBeenCalledTimes(1);
  });

  it('lays out list-only when the map cannot draw, and retries with a fresh map', () => {
    const { result } = renderSelection();
    act(() => result.current.handleMapUnavailable());
    expect(result.current.mapAvailable).toBe(false);
    act(() => result.current.retryMap());
    expect(result.current.mapAvailable).toBe(true);
    expect(result.current.mapAttempt).toBe(1);
  });

  it('returns the same object while nothing it holds has changed', () => {
    const { result, rerender } = renderSelection();
    const first = result.current;
    rerender({});
    expect(result.current).toBe(first);
  });
});

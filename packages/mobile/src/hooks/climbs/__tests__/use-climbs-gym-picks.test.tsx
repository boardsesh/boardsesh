// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { GymPickRow } from '@boardsesh/graphql/operations';

const state = vi.hoisted(() => ({
  isAuthenticated: true,
  authLoading: false,
  loaded: true,
  firstReadInFlight: false,
  offline: false,
  viewerUserId: 'user-1' as string | null,
  enabled: true,
  dismissed: false,
  placeRowShown: false,
  picks: [] as GymPickRow[],
  useGymPicks: vi.fn(),
  useOpenGymPick: vi.fn(),
  openPick: vi.fn(),
  dismiss: vi.fn(),
  showToast: vi.fn(),
  push: vi.fn(),
}));

vi.mock('../../../components/gym-page/use-gym-page-data', () => ({
  useGymPageGym: () => ({ data: { uuid: 'gym-1', name: 'Toolbox', isPublic: true, isListed: true } }),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: state.push }) }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: state.isAuthenticated, isLoading: state.authLoading }),
}));
vi.mock('../../use-is-offline', () => ({ useIsOffline: () => state.offline }));
vi.mock('../../use-viewer-user-id', () => ({ useViewerUserId: () => state.viewerUserId }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: state.showToast }) }));
vi.mock('../../../settings/hooks', () => ({ useSetting: () => [state.placeRowShown, vi.fn()] }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/gym-picks/gym-picks-flags', () => ({ useGymPicksEnabled: () => state.enabled }));
vi.mock('../../../lib/gym-picks/gym-picks-dismissed', () => ({
  useGymPicksDismissed: () => ({ dismissed: state.dismissed, dismiss: state.dismiss, restore: vi.fn() }),
}));
vi.mock('../../../lib/graphql/hooks/use-gym-picks', () => ({
  useGymPicks: (gymUuid: string | null, options: unknown) => {
    state.useGymPicks(gymUuid, options);
    return {
      picks: state.picks,
      loaded: state.loaded,
      isLoading: false,
      isFirstReadInFlight: state.firstReadInFlight,
      refetch: vi.fn(),
    };
  },
}));
vi.mock('../../../lib/gym-picks/use-open-gym-pick', () => ({
  useOpenGymPick: (options: unknown) => {
    state.useOpenGymPick(options);
    return state.openPick;
  },
}));

const { useClimbsGymPicks } = await import('../use-climbs-gym-picks');

const tb2 = { uuid: 'tb2', name: 'TB2', gymUuid: 'gym-1', gymName: 'Toolbox' } as unknown as UserBoard;

function pick(boardUuid: string, playlistUuid: string): GymPickRow {
  return {
    position: 0,
    fitCount: null,
    angle: null,
    isVisibleToClimbers: true,
    shownToViewer: true,
    board: { uuid: boardUuid, name: boardUuid } as GymPickRow['board'],
    playlist: { uuid: playlistUuid, name: playlistUuid, boardType: 'tension', climbCount: 10 },
  };
}

describe('useClimbsGymPicks', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    Object.assign(state, {
      isAuthenticated: true,
      authLoading: false,
      loaded: true,
      firstReadInFlight: false,
      offline: false,
      viewerUserId: 'user-1',
      enabled: true,
      dismissed: false,
      placeRowShown: false,
      picks: [],
    });
  });

  it("shows the gym's picks with this board's first, read under the gym page's key", () => {
    state.picks = [pick('kilter', 'k1'), pick('tb2', 't1')];
    const { result } = renderHook(() => useClimbsGymPicks(tb2));
    expect(result.current.visible).toBe(true);
    expect(result.current.gymName).toBe('Toolbox');
    expect(result.current.picks.map((entry) => entry.playlist.uuid)).toEqual(['t1', 'k1']);
    expect(state.useGymPicks).toHaveBeenCalledWith('gym-1', { enabled: true, viewerId: 'user-1', forHome: false });
  });

  it("opens a pick through the shared hook as the Climbs surface, with the card's place", () => {
    state.picks = [pick('kilter', 'k1')];
    const { result } = renderHook(() => useClimbsGymPicks(tb2));
    result.current.onOpenPick(state.picks[0], 0);
    expect(state.useOpenGymPick).toHaveBeenCalledWith({ surface: 'climbs', stack: 'root' });
    expect(state.openPick).toHaveBeenCalledWith({ board: state.picks[0].board, playlistUuid: 'k1' }, 0);
  });

  it('leaves the caption as text while the place row above already links to the gym', () => {
    state.picks = [pick('tb2', 't1')];
    state.placeRowShown = true;
    const { result } = renderHook(() => useClimbsGymPicks(tb2));
    expect(result.current).toMatchObject({ visible: true, gymName: 'Toolbox', onOpenGym: null });
  });

  it("links the caption to the gym's page with the place row off, returning to Climbs", () => {
    state.picks = [pick('tb2', 't1')];
    const { result } = renderHook(() => useClimbsGymPicks(tb2));
    act(() => result.current.onOpenGym?.());
    expect(state.push).toHaveBeenCalledWith({
      pathname: '/gyms/[gym]',
      params: { gym: 'gym-1', returnTo: '/(tabs)/climbs' },
    });
  });

  it('shows them to everyone on Home, whatever they hid on Climbs, and comes back there', () => {
    state.picks = [pick('tb2', 't1')];
    state.dismissed = true;
    state.placeRowShown = true;
    const home = { surface: 'home', returnTo: '/(tabs)/home' } as const;
    const { result } = renderHook(() => useClimbsGymPicks(tb2, home));
    expect(result.current.visible).toBe(true);
    expect(state.useGymPicks).toHaveBeenCalledWith('gym-1', { enabled: true, viewerId: 'user-1', forHome: true });
    expect(state.useOpenGymPick).toHaveBeenCalledWith({ surface: 'home', stack: 'root' });
    act(() => result.current.onOpenGym?.());
    expect(state.push).toHaveBeenCalledWith({
      pathname: '/gyms/[gym]',
      params: { gym: 'gym-1', returnTo: '/(tabs)/home' },
    });
    const { result: hidden } = renderHook(() => useClimbsGymPicks(tb2, { ...home, enabled: false }));
    expect(hidden.current.visible).toBe(false);
    expect(state.useGymPicks).toHaveBeenLastCalledWith('gym-1', { enabled: false, viewerId: 'user-1', forHome: true });
  });

  it('offers no gym link for an unlisted gym or a board with no gym name', () => {
    state.picks = [pick('tb2', 't1')];
    const unlistedGym = { ...tb2, gymIsListed: false } as UserBoard;
    expect(renderHook(() => useClimbsGymPicks(unlistedGym)).result.current.onOpenGym).toBeNull();
    const unnamed = { ...tb2, gymName: null } as UserBoard;
    expect(renderHook(() => useClimbsGymPicks(unnamed)).result.current.onOpenGym).toBeNull();
  });

  it('hides the shelf for the gym and says where it comes back from', () => {
    state.picks = [pick('tb2', 't1')];
    const { result } = renderHook(() => useClimbsGymPicks(tb2));
    act(() => result.current.onDismiss());
    expect(state.dismiss).toHaveBeenCalledTimes(1);
    expect(state.showToast).toHaveBeenCalledWith('mobile.gymPicks.hiddenToast');
  });

  it('stays hidden once dismissed, and on a board with no gym reads nothing', () => {
    state.picks = [pick('tb2', 't1')];
    state.dismissed = true;
    expect(renderHook(() => useClimbsGymPicks(tb2)).result.current.visible).toBe(false);
    state.dismissed = false;
    const own = { ...tb2, gymUuid: null, gymName: null } as UserBoard;
    expect(renderHook(() => useClimbsGymPicks(own)).result.current.visible).toBe(false);
    expect(state.useGymPicks).toHaveBeenLastCalledWith(null, { enabled: true, viewerId: 'user-1', forHome: false });
  });

  it("waits for a signed-in climber's id before reading, and reads signed out as nobody", () => {
    state.viewerUserId = null;
    renderHook(() => useClimbsGymPicks(tb2));
    expect(state.useGymPicks).toHaveBeenLastCalledWith('gym-1', { enabled: false, viewerId: null, forHome: false });
    state.isAuthenticated = false;
    renderHook(() => useClimbsGymPicks(tb2));
    expect(state.useGymPicks).toHaveBeenLastCalledWith('gym-1', { enabled: true, viewerId: null, forHome: false });
  });

  it('is pending while the first read is out or the viewer is unknown, then not once it answers or fails', () => {
    state.loaded = false;
    state.firstReadInFlight = true;
    const reading = renderHook(() => useClimbsGymPicks(tb2)).result.current;
    expect(reading).toMatchObject({ visible: false, pending: true });

    state.firstReadInFlight = false;
    expect(renderHook(() => useClimbsGymPicks(tb2)).result.current.pending).toBe(false);

    state.viewerUserId = null;
    expect(renderHook(() => useClimbsGymPicks(tb2)).result.current.pending).toBe(true);

    state.viewerUserId = 'user-1';
    state.loaded = true;
    state.picks = [pick('tb2', 't1')];
    expect(renderHook(() => useClimbsGymPicks(tb2)).result.current).toMatchObject({ visible: true, pending: false });
  });

  it('lets go when a signed-in viewer stays unknown with no connection, like a failed read', () => {
    state.loaded = false;
    state.viewerUserId = null;
    state.offline = true;
    const { result } = renderHook(() => useClimbsGymPicks(tb2));
    expect(result.current).toMatchObject({ visible: false, pending: false });
    expect(state.useGymPicks).toHaveBeenLastCalledWith('gym-1', { enabled: false, viewerId: null, forHome: false });
  });

  it('does not read for a shelf this climber hid', () => {
    state.dismissed = true;
    const { result } = renderHook(() => useClimbsGymPicks(tb2));
    expect(state.useGymPicks).toHaveBeenLastCalledWith('gym-1', { enabled: false, viewerId: 'user-1', forHome: false });
    expect(result.current.pending).toBe(false);
  });
});

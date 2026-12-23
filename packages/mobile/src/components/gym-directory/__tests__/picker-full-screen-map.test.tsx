// @vitest-environment jsdom
//
// Pick B1 (#8961): with `gym-finder-v2` on iOS, the picker's ways to the gym map
// (Near you's Map, In range's Search gyms, the in-sheet card's Expand) open
// the full-screen `/gym-map`: a root cover over the picker's sheet, which
// stays intact under it. A board used there leaves for the picker's own tab
// (`dismissTo(returnTo)` closes both); ✕ goes back to the picker. Android
// keeps the in-sheet map whatever the flag says (use-gym-finder-v2.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';

type ActivateOptions = { source?: 'onboarding'; returnTo: string };
type AnalyticsOptions = { surface?: string; returnTo: string };

const flags = vi.hoisted(() => ({ gymFinderV2: false as boolean | undefined }));
const platform = vi.hoisted(() => ({ OS: 'ios' }));
const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  back: vi.fn(),
  dismissTo: vi.fn(),
  canGoBack: vi.fn(() => true),
}));
const bindMock = vi.hoisted(() => vi.fn((): Promise<void> => Promise.resolve()));
const captured = vi.hoisted(() => ({
  activateOptions: null as ActivateOptions | null,
  analyticsOptions: null as AnalyticsOptions | null,
}));

vi.mock('expo-router', () => ({ useRouter: () => routerMock }));
vi.mock('react-native', () => ({ Platform: platform }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => (key === 'gym-finder-v2' ? flags.gymFinderV2 : undefined),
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
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../gym-page/use-gym-route-stack', () => ({ useGymRouteStack: () => 'gym-map' }));

const { useOpenGymMap } = await import('../../board-discovery/use-open-gym-map');
const { useGymFinderPicks } = await import('../use-gym-finder-picks');

const router = routerMock as unknown as Parameters<typeof useOpenGymMap>[0];
const KILTER_WALL = { uuid: 'wall-1', boardType: 'kilter' } as unknown as UserBoard;

function openedRoute(): { pathname: string; params: Record<string, string> } {
  expect(routerMock.push).toHaveBeenCalledOnce();
  const [[route]] = routerMock.push.mock.calls as [[{ pathname: string; params: Record<string, string> }]];
  return route;
}

beforeEach(() => {
  vi.clearAllMocks();
  flags.gymFinderV2 = false;
  platform.OS = 'ios';
  routerMock.canGoBack.mockReturnValue(true);
  captured.activateOptions = null;
  captured.analyticsOptions = null;
});

describe("the picker's way to the gym map", () => {
  it('opens the full-screen cover, with the picker return and source, once the flag is on (iOS)', () => {
    flags.gymFinderV2 = true;
    const { result } = renderHook(() => useOpenGymMap(router, '/(tabs)/discover', 'onboarding'));
    act(() => result.current());
    expect(openedRoute()).toEqual({
      pathname: '/gym-map',
      params: { returnTo: '/(tabs)/discover', source: 'onboarding', from: 'picker' },
    });
  });

  it.each([false, undefined])('keeps the in-sheet map while the flag is %s', (flag) => {
    flags.gymFinderV2 = flag;
    const { result } = renderHook(() => useOpenGymMap(router, '/(tabs)/climbs', undefined));
    act(() => result.current());
    expect(openedRoute()).toEqual({ pathname: '/boards/gyms', params: { returnTo: '/(tabs)/climbs', from: 'picker' } });
  });

  it.each(['android', 'web'])('keeps the in-sheet map on %s with the flag on', (os) => {
    platform.OS = os;
    flags.gymFinderV2 = true;
    const { result } = renderHook(() => useOpenGymMap(router, '/(tabs)/climbs', undefined));
    act(() => result.current());
    expect(openedRoute()).toEqual({ pathname: '/boards/gyms', params: { returnTo: '/(tabs)/climbs', from: 'picker' } });
  });

  it('reads the flag at the tap, so a flag that resolves late still opens the cover', () => {
    const { result, rerender } = renderHook(() => useOpenGymMap(router, '/(tabs)/climbs', undefined));
    flags.gymFinderV2 = true;
    rerender();
    act(() => result.current());
    expect(openedRoute().pathname).toBe('/gym-map');
  });
});

describe('the cover over the picker', () => {
  const root = readFileSync(join(__dirname, '../../../application-root.tsx'), 'utf8');
  const code = root.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '');

  function screenOptions(name: string): string {
    const start = code.indexOf(`name="${name}"`);
    expect(start).toBeGreaterThan(-1);
    return code.slice(start, code.indexOf('/>', start));
  }

  it('is a root transparentModal declared after the picker, so it presents over its sheet', () => {
    expect(screenOptions('gym-map')).toContain("presentation: 'transparentModal'");
    expect(code.indexOf('name="gym-map"')).toBeGreaterThan(code.indexOf('name="boards"'));
  });

  it('is never a fullScreenModal, which breaks the iOS 26 tab bar', () => {
    expect(screenOptions('gym-map')).not.toContain('fullScreenModal');
  });
});

describe('a pick on the cover', () => {
  const coverRoute = { returnTo: '/(tabs)/discover', source: 'onboarding', from: 'picker' };

  it('binds the board and leaves for the picker tab, closing the cover and the picker', () => {
    const { result } = renderHook(() => useGymFinderPicks(coverRoute));
    act(() => result.current.activate(KILTER_WALL));
    expect(bindMock).toHaveBeenCalledWith(KILTER_WALL, { pickSource: 'gym_finder', section: 'map' });
    // useActivateBoard dismisses to this tab after the bind (use-activate-board.test.tsx).
    expect(captured.activateOptions).toMatchObject({ source: 'onboarding', returnTo: '/(tabs)/discover' });
    // The picker counted the opening; the cover never counts a second.
    expect(captured.analyticsOptions).toMatchObject({ surface: 'gym_finder_from_picker' });
  });

  it('goes back to the picker on ✕, leaving its sheet as it was', () => {
    const { result } = renderHook(() => useGymFinderPicks(coverRoute));
    act(() => result.current.closeScreen());
    expect(routerMock.back).toHaveBeenCalledOnce();
    expect(routerMock.dismissTo).not.toHaveBeenCalled();
  });
});

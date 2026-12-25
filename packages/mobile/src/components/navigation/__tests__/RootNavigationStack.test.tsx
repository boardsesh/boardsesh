// @vitest-environment jsdom
import { createElement, memo, useSyncExternalStore, type ReactNode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const route = vi.hoisted(() => ({
  pathname: '/boards',
  listeners: new Set<() => void>(),
  orientation: undefined as string | undefined,
  barsHidden: false,
  statusBarStyle: undefined as string | undefined,
  colorScheme: 'light' as 'light' | 'dark',
  headerBlurEffect: undefined as string | undefined,
  glassCapable: false,
  platformOS: 'android',
  isPad: false,
  width: 400,
  height: 800,
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return route.platformOS;
    },
    get isPad() {
      return route.isPad;
    },
  },
  Dimensions: {
    get: () => ({ width: route.width, height: route.height }),
    addEventListener: () => ({ remove: vi.fn() }),
  },
  useWindowDimensions: () => ({ width: route.width, height: route.height }),
}));
const usePath = () =>
  useSyncExternalStore(
    (listener) => {
      route.listeners.add(listener);
      return () => {
        route.listeners.delete(listener);
      };
    },
    () => route.pathname,
  );
vi.mock('expo-router', () => ({
  usePathname: () => usePath(),
  useSegments: () => usePath().split('/').slice(1),
  Stack: ({
    screenOptions,
    children,
  }: {
    screenOptions: {
      orientation?: string;
      statusBarHidden?: boolean;
      navigationBarHidden?: boolean;
      statusBarStyle?: string;
      headerBlurEffect?: string;
    };
    children: ReactNode;
  }) => {
    route.orientation = screenOptions.orientation;
    route.barsHidden = Boolean(screenOptions.statusBarHidden && screenOptions.navigationBarHidden);
    route.statusBarStyle = screenOptions.statusBarStyle;
    route.headerBlurEffect = screenOptions.headerBlurEffect;
    return createElement('div', null, children);
  },
}));
vi.mock('../../../theme/navigation', () => ({ glassStackScreenOptions: {} }));
vi.mock('../../../hooks/use-glass-capability', () => ({ useGlassCapability: () => route.glassCapable }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ colorScheme: route.colorScheme }) }));
import { postScreenOpens, publishRouteOnTop, setSeeThrough } from '../../../lib/see-through-screen';
import { RootNavigationStack } from '../RootNavigationStack';
const FrozenProvider = memo(
  ({ children }: { children: ReactNode }) => children,
  () => true,
);
function navigate(pathname: string) {
  act(() => {
    route.pathname = pathname;
    route.listeners.forEach((listener) => listener());
  });
}
afterEach(() => {
  cleanup();
  route.pathname = '/boards';
  route.platformOS = 'android';
  route.colorScheme = 'light';
  route.isPad = false;
  route.width = 400;
  route.height = 800;
  route.glassCapable = false;
});
describe('root header blur', () => {
  it('gives root-level pushed screens no legacy blur on iOS 26 glass', () => {
    route.platformOS = 'ios';
    route.glassCapable = true;
    render(createElement(RootNavigationStack, null, 'screen'));
    expect(route.headerBlurEffect).toBeUndefined();
  });
  it('keeps the systemMaterial blur on iOS without glass', () => {
    route.platformOS = 'ios';
    route.glassCapable = false;
    render(createElement(RootNavigationStack, null, 'screen'));
    expect(route.headerBlurEffect).toBe('systemMaterial');
  });
});
describe('Android status bar icons', () => {
  it('contrasts with the theme and follows a switch while the app is open', () => {
    const { rerender } = render(createElement(RootNavigationStack, null, 'screen'));
    expect(route.statusBarStyle).toBe('dark');
    route.colorScheme = 'dark';
    rerender(createElement(RootNavigationStack, null, 'screen'));
    expect(route.statusBarStyle).toBe('light');
    route.colorScheme = 'light';
    rerender(createElement(RootNavigationStack, null, 'screen'));
    expect(route.statusBarStyle).toBe('dark');
  });
  it.each(['/profile-recap', '/compare', '/video', '/post-video', '/share-video'])(
    'stays light over the always-dark %s, then follows the theme again',
    (page) => {
      render(createElement(RootNavigationStack, null, 'screen'));
      navigate(page);
      expect(route.statusBarStyle).toBe('light');
      navigate('/profile');
      expect(route.statusBarStyle).toBe('dark');
    },
  );
  it('leaves them alone under a Post screen with nothing to see yet', () => {
    publishRouteOnTop(['boards']);
    render(createElement(RootNavigationStack, null, 'screen'));
    act(() => postScreenOpens('draft', { hasVideo: false }));
    navigate('/post-video');
    expect(route.statusBarStyle).toBe('dark');
    act(() => setSeeThrough('draft', false));
    expect(route.statusBarStyle).toBe('light');
  });
  it('leaves the iOS status bar to SystemBars', () => {
    route.platformOS = 'ios';
    render(createElement(RootNavigationStack, null, 'screen'));
    expect(route.statusBarStyle).toBeUndefined();
  });
});
describe('fullscreen native orientation', () => {
  it.each([false, true])('keeps the iOS header blur gate through fullscreen rotation (glass=%s)', (glassCapable) => {
    route.platformOS = 'ios';
    route.glassCapable = glassCapable;
    const { rerender } = render(createElement(RootNavigationStack, null, 'screen'));
    const expectedBlur = glassCapable ? undefined : 'systemMaterial';
    navigate('/spray-led-fullscreen');
    expect(route.orientation).toBe('all');
    expect(route.headerBlurEffect).toBe(expectedBlur);
    route.width = 800;
    route.height = 400;
    rerender(createElement(RootNavigationStack, null, 'screen'));
    expect(route.orientation).toBe('all');
    expect(route.headerBlurEffect).toBe(expectedBlur);
    navigate('/boards');
    expect(route.orientation).toBe('portrait');
    expect(route.headerBlurEffect).toBe(expectedBlur);
  });

  it('unlocks attached screens below a frozen provider and restores portrait on exit', () => {
    render(createElement(FrozenProvider, null, createElement(RootNavigationStack, null, 'screen')));
    expect(route.orientation).toBe('portrait');
    navigate('/spray-led-fullscreen');
    expect(route.orientation).toBe('all');
    expect(route.barsHidden).toBe(true);
    route.width = 800;
    route.height = 400;
    navigate('/boards');
    expect(route.orientation).toBe('portrait');
    expect(route.barsHidden).toBe(false);
  });

  it('lets a fullscreen editor open in portrait and rotate without resetting the stack orientation', () => {
    const { rerender } = render(createElement(RootNavigationStack, null, 'screen'));
    navigate('/spray-led-fullscreen');
    expect(route.orientation).toBe('all');
    route.width = 800;
    route.height = 400;
    rerender(createElement(RootNavigationStack, null, 'screen'));
    expect(route.orientation).toBe('all');
    navigate('/boards');
    expect(route.orientation).toBe('portrait');
  });
  it('keeps tablet defaults after the temporary fullscreen orientation', () => {
    route.width = 800;
    route.height = 1200;
    render(createElement(RootNavigationStack, null, 'screen'));
    expect(route.orientation).toBeUndefined();
    navigate('/spray-led-fullscreen');
    expect(route.orientation).toBe('all');
    navigate('/boards');
    expect(route.orientation).toBeUndefined();
  });
  it('locks an iPhone to portrait', () => {
    route.platformOS = 'ios';
    route.width = 393;
    route.height = 852;
    render(createElement(RootNavigationStack, null, 'screen'));
    expect(route.orientation).toBe('portrait');
  });
  it('leaves an iPad free to rotate', () => {
    route.platformOS = 'ios';
    route.isPad = true;
    route.width = 834;
    route.height = 1194;
    render(createElement(RootNavigationStack, null, 'screen'));
    expect(route.orientation).toBeUndefined();
  });
  it("follows a foldable from its outer display to its inner one, and keeps fullscreen at 'all'", () => {
    route.platformOS = 'ios';
    route.width = 393;
    route.height = 852;
    render(createElement(RootNavigationStack, null, 'screen'));
    expect(route.orientation).toBe('portrait');
    route.width = 1000;
    route.height = 780;
    navigate('/climbs');
    expect(route.orientation).toBeUndefined();
    navigate('/spray-led-fullscreen');
    expect(route.orientation).toBe('all');
    route.width = 780;
    route.height = 1000;
    navigate('/climbs');
    expect(route.orientation).toBeUndefined();
    route.width = 393;
    route.height = 852;
    navigate('/boards');
    expect(route.orientation).toBe('portrait');
  });
});

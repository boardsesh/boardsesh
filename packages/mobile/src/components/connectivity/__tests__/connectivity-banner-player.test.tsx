// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

type ChildProps = { children?: ReactNode };
const ctrl = vi.hoisted(() => ({ coversPlayer: false, kind: 'active', announce: vi.fn(), publishHeight: vi.fn() }));

vi.mock('react-native', () => ({
  View: ({ children }: ChildProps) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFill: {} },
  Platform: { OS: 'android', select: (options: Record<string, unknown>) => options.android ?? options.default },
  AccessibilityInfo: { announceForAccessibility: ctrl.announce },
}));
vi.mock('react-native-reanimated', () => {
  const animation = { duration: () => animation };
  return {
    default: { View: ({ children }: ChildProps) => createElement('div', null, children) },
    FadeIn: animation,
    FadeOut: animation,
  };
});
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children }: ChildProps) => createElement('button', null, children),
}));
vi.mock('../../navigation/TabBarHideFollower', () => ({ TabBarHideFollower: ({ children }: ChildProps) => children }));
vi.mock('../../Text', () => ({ Text: ({ children }: ChildProps) => createElement('span', null, children) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../CardActionRow', () => ({ CardActionRow: () => null }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, colorScheme: 'dark' }),
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useConnectivityBannerEnabled: () => true,
  useFeatureFlagsResolved: () => true,
}));
vi.mock('../../../providers/launch-ready-context', () => ({ useLaunchReady: () => true }));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ connectivityBannerBottom: 0 }),
}));
vi.mock('../../../hooks/use-root-overlays-cover-player', () => ({
  useRootOverlaysCoverPlayer: () => ctrl.coversPlayer,
}));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => true }));
vi.mock('../../../lib/connectivity-banner-inset-store', () => ({
  publishConnectivityBannerHeight: ctrl.publishHeight,
}));
vi.mock('../use-connectivity-banner', () => ({
  useConnectivityBanner: () => ({
    state: { kind: ctrl.kind, reason: 'device_offline', expanded: true, pendingCount: 0 },
  }),
}));

const { ConnectivityBanner } = await import('../ConnectivityBanner');
const TITLE = 'mobile.connectivity.noSignal.title';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ConnectivityBanner on the player (#9009)', () => {
  it('leaves the action row clear, still speaks the outage, and returns with the tabs', () => {
    vi.useFakeTimers();
    ctrl.coversPlayer = true;
    const banner = render(<ConnectivityBanner />);
    expect(banner.queryByText(TITLE)).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(ctrl.announce).toHaveBeenCalledExactlyOnceWith(TITLE);
    // The lists behind keep the room they had.
    expect(ctrl.publishHeight).not.toHaveBeenCalled();

    ctrl.coversPlayer = false;
    banner.rerender(<ConnectivityBanner />);
    expect(banner.queryByText(TITLE)).toBeTruthy();
  });
});

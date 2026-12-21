import { useMemo, type ReactNode } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { computeBottomChromeMetrics } from '../../hooks/bottom-chrome-metrics';
import { BottomChromeMetricsValueProvider } from '../../hooks/use-bottom-chrome-metrics';
import { useTheme } from '../../providers/theme-provider';

/**
 * Bottom-chrome metrics for the story root, which mounts no queue, session,
 * rest timer, connectivity banner or flags for the app's provider to read.
 * Every story is a pushed view outside the tabs with nothing playing, so a
 * view that calls `useBottomChromeMetrics()` gets the same reserve it gets on a
 * pushed route with no current climb: the safe-area inset, no toolbar.
 */
export function StoryBottomChromeMetricsProvider({ children }: { children: ReactNode }) {
  const { bottom } = useSafeAreaInsets();
  const { variant } = useTheme();
  const metrics = useMemo(
    () =>
      computeBottomChromeMetrics({
        uiVariant: variant,
        usesNativeTabBar: false,
        insetsBottom: bottom,
        insideTabs: false,
        onAccessorySurface: false,
        hasCurrentClimb: false,
        nativeAccessoryPresented: false,
      }),
    [variant, bottom],
  );
  return <BottomChromeMetricsValueProvider value={metrics}>{children}</BottomChromeMetricsValueProvider>;
}

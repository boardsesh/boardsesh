import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { Stack, usePathname } from 'expo-router';
import { glassStackScreenOptions } from '../../theme/navigation';
import { useDeviceLayout } from '../../hooks/use-device-layout';
import { useHeaderBlurEffect } from '../../hooks/use-header-blur-effect';
import { useSegmentsInSight } from '../../lib/see-through-screen';
import { useTheme } from '../../providers/theme-provider';

/** These paint a fixed dark page whatever the app's theme. */
const DARK_ROUTES: ReadonlySet<string> = new Set([
  'profile-recap',
  'review-videos',
  'compare',
  'video',
  'post-video',
  'share-video',
]);

// Subscribe here, below SQLiteProvider's memo boundary. Android reapplies window
// traits from attached underlying screens during transparent-modal rotation, so
// every root scene must agree until fullscreen closes.
export function RootNavigationStack({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [routeInSight = ''] = useSegmentsInSight();
  const { colorScheme } = useTheme();
  const { isTablet, foldableInnerDisplay } = useDeviceLayout();
  // Root-level pushed screens inherit the same blur gate as every glass stack.
  const headerBlurEffect = useHeaderBlurEffect();
  const isSprayFullscreen = pathname === '/spray-led-fullscreen';
  const hasDarkGround = colorScheme === 'dark' || DARK_ROUTES.has(routeInSight);
  const resolveOrientation = () => {
    if (isSprayFullscreen) {
      return 'all' as const;
    }
    if (Platform.OS !== 'web' && !isTablet && !foldableInnerDisplay) {
      return 'portrait' as const;
    }
    return undefined;
  };
  const orientation = resolveOrientation();
  return (
    <Stack
      screenOptions={{
        ...glassStackScreenOptions,
        headerBlurEffect,
        headerShown: false,
        contentStyle: undefined,
        orientation,
        // Attached Android screens reapply these traits during a window update.
        ...(Platform.OS === 'android'
          ? {
              statusBarHidden: isSprayFullscreen,
              navigationBarHidden: isSprayFullscreen,
              // Setting statusBarHidden makes react-native-screens own the status bar,
              // and without a style it forces light icons over <SystemBars>.
              statusBarStyle: hasDarkGround ? ('light' as const) : ('dark' as const),
            }
          : {}),
      }}
    >
      {children}
    </Stack>
  );
}

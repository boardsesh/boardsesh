import { useMemo } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { useTheme } from '../providers/theme-provider';
import { resolveMiniPlayerHost } from './mini-player-host';
import { useTabChrome } from './use-bottom-accessory';
import { useDeviceLayout } from './use-device-layout';
import { usePhoneSplit } from './use-phone-split';
import { resolveCurrentClimbSurface } from './current-climb-surface';

/** Where the current climb shows right now. See `resolveCurrentClimbSurface`. */
export function useCurrentClimbSurface() {
  const { variant } = useTheme();
  const { isTablet, widthClass } = useDeviceLayout();
  const { width: windowWidth } = useWindowDimensions();
  const { nativeTabBar, nativeAccessory } = useTabChrome();
  const phoneSplit = usePhoneSplit();
  const { sidebarShell, home } = resolveCurrentClimbSurface({
    isTablet,
    widthClass,
    windowWidth,
    nativeTabBar,
    nativeAccessory,
    phoneSplit,
  });
  const miniPlayerHost = resolveMiniPlayerHost({
    home,
    variant,
    platformOS: Platform.OS,
    sidebarShell,
    classicPhone: nativeTabBar && !isTablet && !nativeAccessory,
  });
  return useMemo(() => ({ sidebarShell, home, miniPlayerHost }), [sidebarShell, home, miniPlayerHost]);
}

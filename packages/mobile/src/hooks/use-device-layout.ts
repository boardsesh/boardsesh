import { useMemo, useSyncExternalStore } from 'react';
import { Dimensions, Platform, useWindowDimensions } from 'react-native';
import {
  resolveDeviceLayout,
  resolveFoldableInnerDisplay,
  resolveIsTablet,
  resolvePhoneSplit,
  resolveWallDeviceClass,
  type DeviceLayout,
  type WallDeviceClass,
} from '../theme/size-class';

// Android can move an unchanged window to a different display. Subscribe
// independently of window size, and expose a stable primitive snapshot.
function subscribeToDisplay(notify: () => void) {
  if (Platform.OS !== 'android') {
    return () => {};
  }
  const subscription = Dimensions.addEventListener('change', notify);
  return () => subscription.remove();
}

function androidShortSide() {
  if (Platform.OS !== 'android') {
    return null;
  }
  const { width, height } = Dimensions.get('screen');
  return Math.min(width, height);
}

/**
 * Android navigation follows the live window, including folds and multi-window.
 * Physical tablet eligibility still controls rotation and wall capabilities.
 * The iPad idiom and browser screen eligibility remain fixed for this mount.
 * Both iPhone split modes follow the live window.
 */
export function useDeviceLayout(): DeviceLayout & {
  isPad: boolean;
  isTablet: boolean;
  wallDeviceClass: WallDeviceClass;
  phoneSplit: boolean;
  foldableInnerDisplay: boolean;
} {
  const { width, height } = useWindowDimensions();
  // `Platform.isPad` is iOS-only (undefined on Android), so guard on the OS too.
  const isPad = Platform.OS === 'ios' && Platform.isPad === true;
  const screen = useMemo(() => Dimensions.get('screen'), []);
  const liveShortSide = useSyncExternalStore(subscribeToDisplay, androidShortSide, androidShortSide);
  const screenLongSide = Math.max(screen.width, screen.height);
  const screenShortSide = liveShortSide ?? Math.min(screen.width, screen.height);
  const isTablet = resolveIsTablet({ platformOS: Platform.OS, isPad, screenShortSide });
  // Android tablets and qualifying web screens are panel-capable regardless of
  // the long side (the live width budget decides the surface); only iPad consults
  // the points floor.
  const wallDeviceClass = resolveWallDeviceClass({ screenLongSide, isPad, isTablet, platformOS: Platform.OS });
  // A boolean, not the height, goes into the memo below, so a height change that
  // leaves the split as it was keeps the returned object's identity.
  const phoneSplit = resolvePhoneSplit({ platformOS: Platform.OS, isTablet, width, height });
  const foldableInnerDisplay = resolveFoldableInnerDisplay({ platformOS: Platform.OS, isTablet, width, height });
  return useMemo(
    () => ({
      ...resolveDeviceLayout({ width, isTablet, platformOS: Platform.OS }),
      isPad,
      isTablet,
      wallDeviceClass,
      phoneSplit,
      foldableInnerDisplay,
    }),
    [width, isPad, isTablet, wallDeviceClass, phoneSplit, foldableInnerDisplay],
  );
}

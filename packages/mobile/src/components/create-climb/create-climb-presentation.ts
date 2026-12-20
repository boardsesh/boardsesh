// How the New climb route is presented, decided by size class rather than by
// device model (docs/mobile/mobile-sheets-vs-routes.md, rule 2 forbids
// `Platform.isPad` alone).
//
// - iPhone (and an iPad in a narrow split): full screen. A root-stack
//   `transparentModal` with an opaque backing, like `/play`: the iOS 26 tab bar
//   stays live behind it, which a `fullScreenModal` would snapshot.
// - iPad at regular width, and the iPhone Duo's inner display: the native
//   editing card it always had (`modal`), which leaves the sidebar in view.
// - Android: the M3 full-screen dialog it always had (`modal`, sliding up).

import { Dimensions, Platform } from 'react-native';
import {
  resolveDeviceLayout,
  resolveFoldableInnerDisplay,
  resolveIsTablet,
  type PlatformOS,
} from '../../theme/size-class';

export type CreateClimbPresentation = 'fullScreen' | 'card' | 'androidDialog';

export type CreateClimbPresentationInput = {
  platformOS: PlatformOS;
  isPad: boolean;
  width: number;
  height: number;
  screenShortSide: number;
};

/** Pure, so every branch is table-tested without react-native. */
export function resolveCreateClimbPresentation(input: CreateClimbPresentationInput): CreateClimbPresentation {
  if (input.platformOS === 'android') {
    return 'androidDialog';
  }
  const isTablet = resolveIsTablet({
    platformOS: input.platformOS,
    isPad: input.isPad,
    screenShortSide: input.screenShortSide,
  });
  const { widthClass } = resolveDeviceLayout({ width: input.width, isTablet });
  if (widthClass === 'regular') {
    return 'card';
  }
  if (
    resolveFoldableInnerDisplay({ platformOS: input.platformOS, isTablet, width: input.width, height: input.height })
  ) {
    return 'card';
  }
  return 'fullScreen';
}

/** The presentation for the window as it is right now. Read when the route is pushed. */
export function currentCreateClimbPresentation(): CreateClimbPresentation {
  const window = Dimensions.get('window');
  const screen = Dimensions.get('screen');
  return resolveCreateClimbPresentation({
    platformOS: Platform.OS as PlatformOS,
    isPad: Platform.OS === 'ios' && Platform.isPad === true,
    width: window.width,
    height: window.height,
    screenShortSide: Math.min(screen.width, screen.height),
  });
}

/** True when the route shows as a native card or dialog rather than full screen. */
export function createClimbUsesModalCard(): boolean {
  return currentCreateClimbPresentation() !== 'fullScreen';
}

/**
 * The route's animation. A full-screen editor and Android's dialog slide up; an
 * iOS card takes no `animation` key, so nothing overrides the system's own.
 */
export function createClimbRouteAnimation(presentation: CreateClimbPresentation = currentCreateClimbPresentation()): {
  animation?: 'slide_from_bottom';
} {
  return presentation === 'card' ? {} : { animation: 'slide_from_bottom' };
}

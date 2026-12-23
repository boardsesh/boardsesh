import { Platform } from 'react-native';
import { useSegments } from 'expo-router';
import { isPlayerRoute } from '../lib/route-segments';

/**
 * True while an overlay mounted at the app root would draw over the player's
 * action row (#9009). The bottom-chrome metrics count `/play` as a tab screen so
 * the tabs behind it don't re-lay out, which puts a root overlay above a queue
 * bar and tab bar that aren't on screen: exactly where the player's buttons are.
 * So the connectivity banner, the queue bar tip and the root rest pill leave
 * while this is true. The player says the outage in its top bar and has its own
 * rest pill.
 *
 * False on iOS: the player is a native modal above the root view there, so these
 * overlays sit behind it with the tabs, and removing them would show as a pop
 * under its open and swipe-to-close animations.
 */
export function useRootOverlaysCoverPlayer(): boolean {
  const playerFocused = isPlayerRoute(useSegments());
  return playerFocused && Platform.OS !== 'ios';
}

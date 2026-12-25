import { Platform } from 'react-native';
import { useSegmentsInSight } from '../lib/see-through-screen';
import { isPlayerRoute, isVideoRoute } from '../lib/route-segments';

/**
 * True while an overlay mounted at the app root would draw over the player's
 * action row (#9009). The bottom-chrome metrics count `/play` as a tab screen so
 * the tabs behind it don't re-lay out, which puts a root overlay above a queue
 * bar and tab bar that aren't on screen: exactly where the player's buttons are.
 * So the connectivity banner, the queue bar tip, the download pill and the root
 * rest pill leave while this is true. The player says the outage in its top bar and has its own
 * rest pill.
 *
 * Compare (`/compare`) is the same kind of cover, with its scrubber and play
 * button down there. Everything it shows is on the phone, so it has no outage to
 * report. A video (`/video`), posting one (`/post-video`) and choosing a climb for one
 * (`/share-video`) say for themselves when they wait for signal.
 *
 * False on iOS: all of them are native modals above the root view there, so these
 * overlays sit behind them with the tabs, and removing them would show as a pop
 * under the open and swipe-to-close animations.
 */
export function useRootOverlaysCoverPlayer(): boolean {
  const segments = useSegmentsInSight();
  return (isPlayerRoute(segments) || isVideoRoute(segments)) && Platform.OS !== 'ios';
}

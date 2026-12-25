import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSegmentsInSight } from '../lib/see-through-screen';
import type { BottomChromeMetrics } from './bottom-chrome-metrics';
import { useBottomChromeMetrics } from './use-bottom-chrome-metrics';
import { usePlayerOverlayBottom } from '../lib/player-overlay-anchor-store';
import { isPlayerRoute, isTabsRoute } from '../lib/route-segments';
import { spacing } from '../theme/tokens';

type FloatingMessageInputs = {
  metrics: Pick<BottomChromeMetrics, 'floatingControlBottom' | 'connectivityBannerBottom'>;
  /** Root (window) bottom inset. */
  insetsBottom: number;
  segments: readonly string[];
  /** The player's own anchor, while it has no section header to float over. */
  playerOverlayBottom: number | null;
};

/**
 * Where a toast or snackbar floats, as a distance from the window's bottom.
 *
 * - On a tab route: the shared `floatingControlBottom` plus an 8pt gap, so it
 *   clears the tab bar, a queue bar or platter while one shows, the rest pill
 *   and the connectivity banner.
 * - On the player (`/play`): low over the first section's header, under the
 *   action row and the wall button. No bar, pill or banner shows there, though
 *   the metrics still count them so the tabs behind don't re-lay out. The gap is
 *   4pt: a two-line Material snackbar (68pt plus its own 8pt margin) just fits
 *   under the controls. With every section hidden the player publishes a spot
 *   over its header instead. On a landscape iPad the first screen fills the
 *   height, so there is no header to float over and a message can reach the
 *   actions; only the logbook Undo draws over the player there.
 * - Anywhere else off the tabs: the root inset, clearing the banner only. Its
 *   height is the gap between the two anchors the metrics expose.
 */
export function computeFloatingMessageBottom({
  metrics,
  insetsBottom,
  segments,
  playerOverlayBottom,
}: FloatingMessageInputs): number {
  if (isTabsRoute(segments)) {
    return metrics.floatingControlBottom + spacing[2];
  }
  if (isPlayerRoute(segments)) {
    return playerOverlayBottom ?? insetsBottom + spacing[1];
  }
  const connectivityBannerClearance = metrics.floatingControlBottom - metrics.connectivityBannerBottom;
  return insetsBottom + connectivityBannerClearance + spacing[2];
}

/** The live anchor. Call it outside the tabs, where `useSafeAreaInsets()` is the window's inset. */
export function useFloatingMessageBottom(): number {
  const metrics = useBottomChromeMetrics();
  const insets = useSafeAreaInsets();
  const segments = useSegmentsInSight();
  const playerOverlayBottom = usePlayerOverlayBottom();
  return computeFloatingMessageBottom({ metrics, insetsBottom: insets.bottom, segments, playerOverlayBottom });
}

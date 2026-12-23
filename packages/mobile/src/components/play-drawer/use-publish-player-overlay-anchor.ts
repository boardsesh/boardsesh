import { useEffect } from 'react';
import { publishPlayerOverlayBottom } from '../../lib/player-overlay-anchor-store';

type PlayerOverlayAnchorInputs = {
  /** The full-screen player with every section hidden. The pane and a player with sections need no anchor. */
  enabled: boolean;
  /** The player's height, 0 until measured. */
  viewportHeight: number;
  /** The climb header's bottom edge from the player's top, 0 until measured. */
  headerBottom: number;
};

/**
 * Sends toasts and snackbars over the climb header while the controls take the
 * bottom of the screen. The header is the one band clear of both the board art
 * and the player's buttons. It fits a one-line message; a two-line snackbar
 * grows up into the top bar for the seconds it shows, rather than over the art.
 */
export function usePublishPlayerOverlayAnchor({
  enabled,
  viewportHeight,
  headerBottom,
}: PlayerOverlayAnchorInputs): void {
  const bottom = enabled && viewportHeight > 0 && headerBottom > 0 ? viewportHeight - headerBottom : null;
  useEffect(() => {
    if (bottom === null) {
      return undefined;
    }
    publishPlayerOverlayBottom(bottom);
    return () => publishPlayerOverlayBottom(null);
  }, [bottom]);
}

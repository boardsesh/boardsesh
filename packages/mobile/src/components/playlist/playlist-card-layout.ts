import { spacing } from '../../theme/tokens';
import type { TextVariant } from '../../theme/typography';

// A Discover card's fixed geometry (#8387), apart from the card so a shelf can
// size itself without importing the card and its art.

/**
 * Discover's two card sizes: `large` (160pt, 2.2 on a phone) for the shelves
 * worth a look, `small` (104pt, 3.4 on a phone) for the long ones.
 */
export type PlaylistCardSize = 'small' | 'large';

export const PLAYLIST_CARD_ART: Record<PlaylistCardSize, number> = { small: 104, large: 160 };

/** The title wraps to two lines and the muted line takes one; a shelf reserves both. */
export const PLAYLIST_CARD_TITLE_LINES = 2;
/** Between the art and the title. */
export const PLAYLIST_CARD_ART_GAP = spacing[2];
/** Between the title and the muted line. */
export const PLAYLIST_CARD_TEXT_GAP = 2;

export function playlistCardTitleVariant(size: PlaylistCardSize): TextVariant {
  return size === 'large' ? 'subheadline' : 'footnote';
}

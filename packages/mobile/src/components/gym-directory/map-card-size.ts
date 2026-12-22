// How tall the map card over a gym list is (MapCardList). The wizard's gym
// steps keep the regular card; the board picker's gym map, with the
// full-screen map one tap away, takes the large one (epic #8961, pick B1).

import { spacing } from '../../theme/tokens';
import { READABLE_CONTENT_WIDTH } from '../ReadableColumn';

export type MapCardSize = 'regular' | 'large';

/** Each size's share of the page, and the floor and ceiling it is clamped to (pt). */
const MAP_CARD_SIZES: Record<MapCardSize, { fraction: number; min: number; max: number }> = {
  regular: { fraction: 0.3, min: 150, max: 240 },
  large: { fraction: 0.42, min: 220, max: 360 },
};

/** The map card's height for a page `pageHeight` tall: regular is 30% of it, 150 to 240 pt; large 42%, 220 to 360 pt. */
export function mapCardHeight(pageHeight: number, size: MapCardSize = 'regular'): number {
  const { fraction, min, max } = MAP_CARD_SIZES[size];
  return Math.min(max, Math.max(min, Math.round(pageHeight * fraction)));
}

/** The card's gap above and below, inside the space the list leaves for it. */
export const MAP_CARD_INSET = spacing[2];
/** The card's gap at each side. */
export const MAP_CARD_SIDE_INSET = spacing[4];

/** The card's width on a page `pageWidth` wide: the readable column less its side gaps. */
export function mapCardWidth(pageWidth: number): number {
  return Math.max(0, Math.min(pageWidth, READABLE_CONTENT_WIDTH) - MAP_CARD_SIDE_INSET * 2);
}

/** The room (pt) a compact pinned card leaves the rows above the keyboard. */
export const PINNED_CARD_ROWS_ROOM = 120;
/** The shortest band (pt) worth showing; shorter, the card folds instead. */
export const PINNED_CARD_MIN_BAND = 88;

/**
 * How much of a compact pinned card shows: what is left above the keyboard
 * once the rows have 120 pt and the card its inset, never more than the card,
 * or 0 (folded) when that is under 88 pt.
 */
export function pinnedMapBandHeight(pageHeight: number, keyboardOverlap: number): number {
  const usual = mapCardHeight(pageHeight);
  const aboveKeyboard = Math.max(0, pageHeight - Math.max(0, keyboardOverlap));
  const band = Math.min(usual, aboveKeyboard - PINNED_CARD_ROWS_ROOM - MAP_CARD_INSET * 2);
  return band < PINNED_CARD_MIN_BAND ? 0 : band;
}

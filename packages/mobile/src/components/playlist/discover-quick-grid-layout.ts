// How Discover's quick grid lays out at each text size. Pure, so the column
// switch and the title cap are tested without rendering.

import { spacing } from '../../theme/tokens';
import { largestUnbrokenFontSize } from './playlist-card-layout';

/** The tile's height and its cover's side (#8387: 179x56 on a 402pt phone, cover 56). */
export const QUICK_TILE_HEIGHT = 56;

/** The grid's side inset and the gap between tiles. */
const GRID_INSET = spacing[4];
const TILE_GAP = spacing[2];
/** The title's inset on each side, between the cover and the tile's edge. */
const TITLE_INSET = spacing[2];

/**
 * From this text size up, one tile to a row. Past xxxLarge (1.353), so it
 * starts at AX1 (1.786): two columns there left a title a few letters a line.
 */
export const QUICK_GRID_ONE_COLUMN_FONT_SCALE = 1.5;

export function quickGridColumns(fontScale: number): 1 | 2 {
  return fontScale >= QUICK_GRID_ONE_COLUMN_FONT_SCALE ? 1 : 2;
}

/** How wide a tile's title can draw, in a grid `gridWidth` wide (its inset included). */
export function quickTileTitleWidth(gridWidth: number, columns: 1 | 2): number {
  const cell = (gridWidth - GRID_INSET * 2 - TILE_GAP * (columns - 1)) / columns;
  return Math.max(0, cell - QUICK_TILE_HEIGHT - TITLE_INSET * 2);
}

/**
 * The `maxFontSizeMultiplier` that keeps every word of a tile's title on one
 * line: the title grows with the text size until its longest word would fill
 * the line, then stops. 0 (no cap) when the width isn't known yet. Never below
 * 1, where React Native ignores the cap: a word too long at the default size
 * breaks there as it always did.
 */
export function quickTileTitleMaxScale(title: string, titleWidth: number, baseFontSize: number): number {
  if (titleWidth <= 0 || baseFontSize <= 0) {
    return 0;
  }
  const largest = largestUnbrokenFontSize(title, titleWidth);
  if (!Number.isFinite(largest)) {
    return 0;
  }
  return Math.max(1, largest / baseFontSize);
}

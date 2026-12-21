import { spacing } from '../../theme/tokens';

// The wall display's sizes (epic #8916, slice 7), from the window alone, so
// the full-screen iPad and the narrowest iPad split (320 pt) both fit without
// scrolling and a test can check them.

/** Padding on every side of the wall display. */
export const WALL_PADDING = spacing[6];
/** Between division columns, or podiums, across and down. */
export const WALL_COLUMN_GAP = spacing[4];
/**
 * The narrowest a division column or a podium gets before the next one moves
 * under it. A podium this wide keeps each place 56 pt for its words
 * (`podiumPlaceTextWidth`): "Reached" (50 pt in SF Pro at caption1's 12 pt)
 * and the widest grade, "V5+" (24 pt), share a line or wrap onto two, and the
 * grade keeps a line of its own up to the 22 pt Dynamic Type size (41 pt).
 */
export const WALL_COLUMN_MIN_WIDTH = 264;
/** Board art width over height, the Kilter and Tension portrait frame. */
const ART_ASPECT = 0.8;
/** The art is at most this share of the window's height... */
const ART_HEIGHT_SHARE = 0.58;
/** ...and of the content's width, so the rail beside it, with who is up or the break, stays on screen. */
const ART_WIDTH_SHARE = 0.5;

export type WallDisplayLayout = {
  art: { width: number; height: number };
  /** Width of each division column or podium; as many share a row as fit. */
  columnWidth: number;
};

export function wallDisplayLayout(window: { width: number; height: number }, columnCount: number): WallDisplayLayout {
  const contentWidth = Math.max(0, window.width - 2 * WALL_PADDING);
  const artWidth = Math.min(
    Math.round(window.height * ART_HEIGHT_SHARE * ART_ASPECT),
    Math.floor(contentWidth * ART_WIDTH_SHARE),
  );
  const fit = Math.floor((contentWidth + WALL_COLUMN_GAP) / (WALL_COLUMN_MIN_WIDTH + WALL_COLUMN_GAP));
  const perRow = Math.max(1, Math.min(Math.max(1, columnCount), fit));
  return {
    art: { width: artWidth, height: Math.round(artWidth / ART_ASPECT) },
    columnWidth: Math.floor((contentWidth - (perRow - 1) * WALL_COLUMN_GAP) / perRow),
  };
}

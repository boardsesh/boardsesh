import { DEFAULT_GRADE_COLOR } from '@boardsesh/board-constants/grade-colors';
import { tameForWhite } from '@boardsesh/playlist-covers';
import { blendOpaque } from '@boardsesh/velvet-tokens';

/** A cover's ground from its top left corner to its bottom right one. */
export type CoverStops = readonly [corner: string, middle: string, end: string];

/** Where the stops sit: the colour is the corner's, and is nearly gone a third of the way across. */
export const COVER_STOP_LOCATIONS = [0, 0.36, 1] as const;

/** White type stands on the corner. Deeper than a playlist cover's 4.6: here the climb is the picture. */
const CORNER_CONTRAST = 5.3;
/** What the colour fades into: near black, with a little of the app's violet. */
const NIGHT = '#0C0814';
/** How much of the grade's colour is left at the middle and at the end. */
const MIDDLE_TINT = 0.17;
const END_TINT = 0.11;

/**
 * A climb's grade colour as a ground: its own colour in the corner behind the grade, and dark under
 * the board. A cover in the full colour hid the climb: most grades are reds and oranges, and so are
 * many lit holds. Grey for a climb nobody graded, so a colour behind one climb always is its grade.
 */
export function gradeStops(gradeColor: string | null | undefined): CoverStops {
  const corner = tameForWhite(gradeColor ?? DEFAULT_GRADE_COLOR, CORNER_CONTRAST);
  return [corner, blendOpaque(corner, NIGHT, MIDDLE_TINT), blendOpaque(corner, NIGHT, END_TINT)];
}

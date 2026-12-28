import { spacing } from '../theme/tokens';

// How a climb row makes room for its name at large text. Pure, so the row, its
// skeleton and the height estimate ask the same questions and get the same
// answers.

/** From this font scale a name may take two lines, and its glyphs move to a line of their own. */
export const CLIMB_ROW_LARGE_TEXT_SCALE = 1.3;

/**
 * The narrowest row, in points at default text size, that keeps the grade in a
 * column beside the name. Dividing the row's width by the font scale gives how
 * much default-size text it holds: a 411dp phone at 200% holds 205, an iPhone at
 * xxxLarge 290.
 */
const GRADE_COLUMN_MIN_SCALED_WIDTH = 270;

/** The ⋮ button's share of the row past the gutter it reaches into. */
const MORE_BUTTON_WIDTH = 44;

/** The grade column at default text size: a three-character grade and a status glyph. */
const GRADE_COLUMN_WIDTH = 64;

/**
 * Whether the grade leaves its column for the line under the name. Never in a
 * drag-reorder host (`allowNameWrapping` false), whose rows share one height.
 */
export function climbRowStacksGrade({
  fontScale,
  rowWidth,
  allowNameWrapping,
}: {
  fontScale: number;
  rowWidth: number | undefined;
  allowNameWrapping: boolean;
}): boolean {
  return (
    allowNameWrapping &&
    rowWidth !== undefined &&
    fontScale >= CLIMB_ROW_LARGE_TEXT_SCALE &&
    rowWidth / fontScale < GRADE_COLUMN_MIN_SCALED_WIDTH
  );
}

/** The room a wrapping name has beside the row's other columns. Errs narrow: not every host draws a ⋮. */
export function climbRowNameWidth({
  rowWidth,
  fontScale,
  thumbnailWidth,
  stacksGrade,
}: {
  rowWidth: number;
  fontScale: number;
  /** 0 on a row without a thumbnail. */
  thumbnailWidth: number;
  stacksGrade: boolean;
}): number {
  const columnGap = spacing[3];
  const thumbnail = thumbnailWidth > 0 ? thumbnailWidth + columnGap : 0;
  const grade = stacksGrade ? 0 : GRADE_COLUMN_WIDTH * fontScale + columnGap;
  return rowWidth - 2 * spacing[4] - thumbnail - grade - MORE_BUTTON_WIDTH;
}

// Where a line may break: whitespace, a hyphen, and around any CJK character.
const BREAK_OPPORTUNITIES = /[\s\-\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]+/;
const NARROW_GLYPHS = /[iljtfrI.,:;'’!|()[\]]/;
const WIDE_GLYPHS = /[mwMW@%]/;
const CAPITALS_AND_DIGITS = /[\p{Lu}\d]/u;

/** A glyph's advance in ems at semibold, rounded up from Roboto and SF. */
function glyphEms(glyph: string): number {
  if (NARROW_GLYPHS.test(glyph)) {
    return 0.4;
  }
  if (WIDE_GLYPHS.test(glyph)) {
    return 0.92;
  }
  if (CAPITALS_AND_DIGITS.test(glyph)) {
    return 0.7;
  }
  // Past Latin, Greek and Cyrillic: an emoji or symbol, about a full em.
  return (glyph.codePointAt(0) ?? 0) > 0x052f ? 1.25 : 0.6;
}

/**
 * The largest font scale at which the name's longest word still fits on one
 * line, so a line only ever breaks between words. Neither platform can be told
 * not to split a word that is too long for its line. Never under 1: a word too
 * long at default size splits as it always has.
 */
export function climbNameMaxFontScale(name: string, nameWidth: number, fontSize: number): number {
  let longestWordEms = 0;
  for (const word of name.split(BREAK_OPPORTUNITIES)) {
    let ems = 0;
    for (const glyph of word) {
      ems += glyphEms(glyph);
    }
    longestWordEms = Math.max(longestWordEms, ems);
  }
  return longestWordEms === 0 ? Infinity : Math.max(1, nameWidth / (longestWordEms * fontSize));
}

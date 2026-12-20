/**
 * Setter monograms: the coloured circle a setter with no photo gets, so a row of
 * setters reads as different people instead of one repeated grey or violet disc.
 *
 * - **Letters:** one, or two when the username splits (`crimp_lord` → CL).
 * - **Colour:** one of eight muted OKLCH hues, hashed from the username, so the same
 *   setter keeps the same colour everywhere. The hues skip the brand violet (OKLCH
 *   hue ~287), which stays for action and selection.
 * - **Fill:** a top-to-bottom gradient from lightness 0.42 to 0.30 at chroma 0.08.
 * - **Ink:** lightness 0.90 in the same hue, at 6:1 or better on the fill's lighter end.
 *
 * Pure TS, shared by every surface that draws a setter. Spec: "Setter circles" in the
 * Discover round-3 cover-art report.
 */
import { oklchToHex } from './oklch';

/**
 * The eight monogram hues (OKLCH degrees), 35° apart from rose round to steel blue.
 * The 120° gap they leave, 235° to 355°, is centred near the brand violet (~287).
 */
export const MONOGRAM_HUES = [355, 25, 60, 95, 130, 165, 200, 235] as const;

/** The monogram fill: a gradient from `topLightness` to `bottomLightness` at one chroma. */
export const MONOGRAM_FILL = { topLightness: 0.42, bottomLightness: 0.3, chroma: 0.08 } as const;

/** The monogram letters: light, faintly tinted with the fill's hue. */
export const MONOGRAM_INK = { lightness: 0.9, chroma: 0.03 } as const;

/** One monogram colour set, as `#RRGGBB`. */
export type MonogramColors = {
  /** The fill at the top of the circle (the lighter end). */
  fillTop: string;
  /** The fill at the bottom of the circle. */
  fillBottom: string;
  /** The letters. */
  ink: string;
};

/** The monogram colours for one OKLCH hue. Exported for tests and previews. */
export function monogramColorsForHue(hue: number): MonogramColors {
  return {
    fillTop: oklchToHex({ lightness: MONOGRAM_FILL.topLightness, chroma: MONOGRAM_FILL.chroma, hue }),
    fillBottom: oklchToHex({ lightness: MONOGRAM_FILL.bottomLightness, chroma: MONOGRAM_FILL.chroma, hue }),
    ink: oklchToHex({ lightness: MONOGRAM_INK.lightness, chroma: MONOGRAM_INK.chroma, hue }),
  };
}

/**
 * The eight colour sets, indexed like `MONOGRAM_HUES`. Worked out once at load, so a
 * list row reads a constant instead of doing colour maths.
 */
export const MONOGRAM_PALETTE: readonly MonogramColors[] = MONOGRAM_HUES.map(monogramColorsForHue);

/**
 * FNV-1a, 32-bit. A plain ×31 string hash bunches short usernames onto a few hues;
 * this spreads them across all eight.
 */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * A username's hue, as an index into `MONOGRAM_HUES` / `MONOGRAM_PALETTE`. Case and
 * surrounding spaces don't change it, so `Crimp_Lord` and `crimp_lord` match.
 */
export function monogramHueIndex(username: string): number {
  return fnv1a(username.trim().toLowerCase()) % MONOGRAM_HUES.length;
}

/**
 * How far a clash steps: half the ring, so the two neighbours land on the most
 * different hues the palette has.
 */
const NEIGHBOUR_HUE_STEP = MONOGRAM_HUES.length / 2;

/**
 * A hue index that differs from the previous item's: `hueIndex` itself, or a step
 * round the ring when the two match. Pass `null` for the first item in a row.
 */
export function distinctMonogramHueIndex(hueIndex: number, previousHueIndex: number | null | undefined): number {
  if (hueIndex !== previousHueIndex) {
    return hueIndex;
  }
  return (hueIndex + NEIGHBOUR_HUE_STEP) % MONOGRAM_HUES.length;
}

/**
 * The hue index of every username in a row, in order, so no two neighbours share a
 * colour. Work it out once per list (a `useMemo`), not per row.
 */
export function monogramHueIndexes(usernames: readonly string[]): number[] {
  const indexes: number[] = [];
  let previous: number | null = null;
  for (const username of usernames) {
    previous = distinctMonogramHueIndex(monogramHueIndex(username), previous);
    indexes.push(previous);
  }
  return indexes;
}

/** Word breaks in a username: underscore, hyphen, full stop and whitespace. */
const WORD_SEPARATORS = /[\s._-]+/;

/** A camelCase boundary: a lowercase letter or digit followed by a capital. */
const CAMEL_CASE_BOUNDARY = /([a-z0-9])([A-Z])/g;

/**
 * Whether a character can start a monogram: an ASCII letter or digit, or anything
 * beyond ASCII (an accented or non-Latin letter). ASCII punctuation and symbols can't.
 */
function canStartMonogram(character: string): boolean {
  const codePoint = character.codePointAt(0) ?? 0;
  if (codePoint > 0x7f) {
    return true;
  }
  return /[0-9A-Za-z]/.test(character);
}

/** The first letter or digit of a word, uppercased, or `''` when it has none. */
function initialOf(word: string): string {
  for (const character of word) {
    if (canStartMonogram(character)) {
      // `toUpperCase` can lengthen a letter (ß → SS); keep its first character.
      return Array.from(character.toUpperCase())[0] ?? '';
    }
  }
  return '';
}

/**
 * The monogram letters for a username: the first letters of its first two words,
 * or one letter when it doesn't split. Words break at `_`, `-`, `.`, whitespace and
 * camelCase: `crimp_lord` → CL, `KilterStudio` → KS, `alex` → A. `''` when the name
 * has no letter or digit at all.
 */
export function monogramLetters(username: string): string {
  return username
    .replace(CAMEL_CASE_BOUNDARY, '$1 $2')
    .split(WORD_SEPARATORS)
    .map(initialOf)
    .filter((initial) => initial !== '')
    .slice(0, 2)
    .join('');
}

import { getGradeColor, getVGradeColor, getFontGradeColor } from '@boardsesh/board-constants/grade-colors';
// Import via the narrow `/boulder-grade-mapping` deep-path so we don't pull
// the whole @boardsesh/board-config module graph (board image dimensions,
// set IDs, moonboard config) into anything that touches the grade helpers.
import { getBoulderGradesForBoard, type BoulderGrade } from '@boardsesh/board-constants/boulder-grade-mapping';

// Re-export for convenience
export { getGradeColor };

type GradeScale = {
  /**
   * V-grades that map from multiple Font grades on this board. Only these need
   * "+" disambiguation when the source difficulty's Font part ends with "+".
   */
  vGradesWithMultipleFontGrades: ReadonlySet<string>;
  gradeByDifficultyId: ReadonlyMap<number, BoulderGrade>;
};

// Keyed by the grade table itself, so every board sharing the default table
// shares one entry and the cache can hold at most one per distinct table.
const GRADE_SCALE_BY_TABLE = new Map<readonly BoulderGrade[], GradeScale>();

function getGradeScale(boardName: string | null | undefined): GradeScale {
  const grades = getBoulderGradesForBoard(boardName);
  const cached = GRADE_SCALE_BY_TABLE.get(grades);
  if (cached) {
    return cached;
  }
  const countByVGrade = new Map<string, number>();
  for (const grade of grades) {
    countByVGrade.set(grade.v_grade, (countByVGrade.get(grade.v_grade) ?? 0) + 1);
  }
  const vGradesWithMultipleFontGrades = new Set<string>();
  for (const [vGrade, count] of countByVGrade) {
    if (count > 1) {
      vGradesWithMultipleFontGrades.add(vGrade);
    }
  }
  const scale: GradeScale = {
    vGradesWithMultipleFontGrades,
    gradeByDifficultyId: new Map(grades.map((grade) => [grade.difficulty_id, grade])),
  };
  GRADE_SCALE_BY_TABLE.set(grades, scale);
  return scale;
}

function extractVGrade(difficulty: string | null | undefined): string | null {
  if (!difficulty) {
    return null;
  }
  const vGradeMatch = difficulty.match(/V\d+\+?/i);
  return vGradeMatch ? vGradeMatch[0].toUpperCase() : null;
}

function extractFontGrade(difficulty: string | null | undefined): string | null {
  if (!difficulty) {
    return null;
  }
  const slashIndex = difficulty.indexOf('/');
  if (slashIndex > 0) {
    return difficulty.substring(0, slashIndex).toUpperCase();
  }
  const fontGradeMatch = difficulty.match(/\d[abc]\+?/i);
  return fontGradeMatch ? fontGradeMatch[0].toUpperCase() : null;
}

/**
 * Format a difficulty string to a V-grade display label.
 * Adds "+" only when the Font grade has "+" AND the V-grade has multiple Font
 * grade mappings on the climb's board (e.g., "6c+/V5" → "V5+" because V5 maps
 * from both 6c and 6c+). V-grades with a single Font mapping (e.g., "7a+/V7")
 * never get a "+". Pass `boardName` so a board with its own conversion gets its
 * own rule: MoonBoard's 6A is V2, so its "6a+/V3" is the only V3 and reads "V3".
 */
export function formatVGrade(difficulty: string | null | undefined, boardName?: string | null): string | null {
  if (!difficulty) {
    return null;
  }
  const vGrade = extractVGrade(difficulty);
  if (!vGrade) {
    return null;
  }
  const slashIndex = difficulty.indexOf('/');
  if (slashIndex > 0) {
    const fontPart = difficulty.substring(0, slashIndex);
    if (fontPart.endsWith('+') && getGradeScale(boardName).vGradesWithMultipleFontGrades.has(vGrade)) {
      return `${vGrade}+`;
    }
  }
  return vGrade;
}

/**
 * Format a difficulty string to a Font grade display label (uppercased).
 */
export function formatFontGrade(difficulty: string | null | undefined): string | null {
  return extractFontGrade(difficulty);
}

export type GradeDisplayFormat = 'v-grade' | 'font' | 'both';
export const DEFAULT_GRADE_DISPLAY_FORMAT: GradeDisplayFormat = 'v-grade';

/** Languages whose climbers read Font grades first (most of Europe), so they default to Font. */
const FONT_FIRST_LANGUAGES: ReadonlySet<string> = new Set(['es', 'fr', 'de', 'it']);

/**
 * The grade format a climber sees before they pick one in settings. Spanish,
 * French, German and Italian climbers grade in Font (6A, 7B+), everyone else in V. Accepts a full
 * locale tag (`fr-CA`, `es_MX`, `de-AT`) and matches on the language subtag.
 */
export function defaultGradeDisplayFormatForLocale(locale: string | null | undefined): GradeDisplayFormat {
  if (!locale) {
    return DEFAULT_GRADE_DISPLAY_FORMAT;
  }
  const language = locale.split(/[-_]/)[0].toLowerCase();
  return FONT_FIRST_LANGUAGES.has(language) ? 'font' : DEFAULT_GRADE_DISPLAY_FORMAT;
}

/** What `'both'` joins its two grades with (`"V5 / 6C"`). */
const BOTH_FORMAT_SEPARATOR = ' / ';

/**
 * Format a difficulty string according to the user's preference.
 * `'v-grade'` → V-style label (`"V5"`, `"V5+"`). `'font'` → Font label
 * (`"6A"`). `'both'` → V then Font (`"V5+ / 6C+"`). `boardName` picks the
 * board's V-grade "+" rule; see {@link formatVGrade}.
 */
export function formatGrade(
  difficulty: string | null | undefined,
  format: GradeDisplayFormat,
  boardName?: string | null,
): string | null {
  if (format === 'font') {
    return formatFontGrade(difficulty);
  }
  if (format === 'both') {
    const vGrade = formatVGrade(difficulty, boardName);
    const fontGrade = formatFontGrade(difficulty);
    if (vGrade && fontGrade) {
      return `${vGrade}${BOTH_FORMAT_SEPARATOR}${fontGrade}`;
    }
    return vGrade ?? fontGrade;
  }
  return formatVGrade(difficulty, boardName);
}

/**
 * A grade label broken back into the pieces `formatGrade` joined: `"V5 / 6C"`
 * → `["V5", "6C"]`, any single-format label → a one-entry array. Lets a
 * cramped surface (a chart's bar-top label, a narrow badge) stack the two
 * grades on separate lines instead of clipping the joined string, without
 * every caller hardcoding the separator.
 */
export function splitGradeLabel(label: string | null | undefined): string[] {
  if (!label) {
    return [];
  }
  return label.split(BOTH_FORMAT_SEPARATOR);
}

/**
 * Format a numeric Aurora difficulty id according to the user's preference.
 * This keeps mobile feed/logbook rows from depending on whatever preformatted
 * grade label the backend sent alongside the id. `boardName` picks the board's
 * labels (MoonBoard's 6A is V2).
 */
export function formatGradeByDifficultyId(
  difficultyId: number | null | undefined,
  format: GradeDisplayFormat,
  boardName?: string | null,
): string | null {
  if (difficultyId == null) {
    return null;
  }
  const grade = getGradeScale(boardName).gradeByDifficultyId.get(difficultyId);
  if (!grade) {
    return null;
  }
  return formatGrade(grade.difficulty_name, format, boardName);
}

/** What a grade band joins its two ends with (`"V3–V5"`). */
const GRADE_BAND_SEPARATOR = '–';
/**
 * The separator when an end carries a "+": thin spaces around the dash, so
 * `"V3+ – V6"` doesn't read as "V3 +– V6". A thin space is also a line break
 * opportunity, so a narrow card can wrap the band there instead of cutting it.
 */
const SPACED_GRADE_BAND_SEPARATOR = '\u2009–\u2009';

/**
 * A playlist's grade band, `"V3–V5"`, from its low and high difficulty ids
 * (the 10th and 90th percentile of its climbs); `"V3+ – V6"`, with thin spaces,
 * when an end carries a "+". One label when both ends read
 * the same (`"V4"`, which also covers 6b..6b+ under the V format), one end when
 * the other is off the scale, and null when neither is on it.
 *
 * `'both'` draws the V format: two `"V3 / 6A"` labels joined is too long for
 * the cards this sits on, and the V grade is the default the app falls back to.
 */
export function formatGradeBand(
  lowDifficultyId: number | null | undefined,
  highDifficultyId: number | null | undefined,
  format: GradeDisplayFormat,
  boardName?: string | null,
): string | null {
  const bandFormat: GradeDisplayFormat = format === 'both' ? 'v-grade' : format;
  const low = formatGradeByDifficultyId(lowDifficultyId, bandFormat, boardName);
  const high = formatGradeByDifficultyId(highDifficultyId, bandFormat, boardName);
  if (!low || !high) {
    return low ?? high;
  }
  if (low === high) {
    return low;
  }
  const separator = low.endsWith('+') || high.endsWith('+') ? SPACED_GRADE_BAND_SEPARATOR : GRADE_BAND_SEPARATOR;
  return `${low}${separator}${high}`;
}

/**
 * Convert a hex color to HSL components.
 * @returns Object with h (0-360), s (0-1), l (0-1)
 */
export function hexToHSL(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16) / 255;
  const g = parseInt(clean.substring(2, 4), 16) / 255;
  const b = parseInt(clean.substring(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;

  if (max === min) {
    return { h: 0, s: 0, l };
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

  let h: number;
  if (max === r) {
    h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  } else if (max === g) {
    h = ((b - r) / d + 2) / 6;
  } else {
    h = ((r - g) / d + 4) / 6;
  }

  return { h: h * 360, s, l };
}

/**
 * Extract hue from a hex color.
 */
function hexToHue(hex: string): number {
  return hexToHSL(hex).h;
}

/**
 * Get a semi-transparent version of a grade color for backgrounds.
 * @param color - Hex color string
 * @param opacity - Opacity value between 0 and 1
 * @returns RGBA color string
 */
export function getGradeColorWithOpacity(color: string | undefined, opacity: number = 0.7): string {
  if (!color) {
    return 'rgba(200, 200, 200, 0.7)';
  }

  // Convert hex to RGB
  const hex = color.replace('#', '');
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);

  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

/**
 * Determine if a color is light or dark (for text contrast).
 * @param hexColor - Hex color string
 * @returns true if the color is light (should use dark text)
 */
export function isLightColor(hexColor: string): boolean {
  const hex = hexColor.replace('#', '');
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);

  // Calculate relative luminance
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5;
}

/**
 * Get appropriate text color (black or white) for a grade color background.
 * @param gradeColor - Hex color string of the background
 * @returns 'black' or 'white' hex string, or 'inherit' for undefined input
 */
export function getGradeTextColor(gradeColor: string | undefined): string {
  if (!gradeColor) {
    return 'inherit';
  }
  return isLightColor(gradeColor) ? '#000000' : '#FFFFFF';
}

/**
 * Get a subtle HSL tint color derived from a climb's grade color.
 * @param difficulty - Difficulty string like "6a/V3" or "V5"
 * @param variant - 'default' for queue bar (30% sat, 88% light), 'light' for list items (20% sat, 94% light)
 * @param darkMode - When true, uses lower lightness values suitable for dark backgrounds
 * @returns HSL color string or undefined if no grade color found
 */
export function getGradeTintColor(
  difficulty: string | null | undefined,
  variant: 'default' | 'light' | 'session' = 'default',
  darkMode?: boolean,
): string | undefined {
  const color = getGradeColor(difficulty);
  if (!color) {
    return undefined;
  }

  const hue = Math.round(hexToHue(color));

  if (darkMode) {
    if (variant === 'light') {
      return `hsl(${hue}, 25%, 22%)`;
    }
    if (variant === 'session') {
      return `hsla(${hue}, 40%, 14%, 0.85)`;
    }
    return `hsla(${hue}, 35%, 28%, 0.6)`;
  }

  if (variant === 'light') {
    return `hsl(${hue}, 20%, 94%)`;
  }
  if (variant === 'session') {
    return `hsl(${hue}, 35%, 82%)`;
  }
  return `hsl(${hue}, 30%, 88%)`;
}

/**
 * Soften a hex color into a readable HSL value for use as text/foreground color.
 * Preserves hue, picks a lightness band that contrasts with the surface.
 */
export function softenColor(hex: string, darkMode?: boolean): string {
  const { h } = hexToHSL(hex);
  if (darkMode) {
    return `hsl(${Math.round(h)}, 80%, 77%)`;
  }
  return `hsl(${Math.round(h)}, 72%, 44%)`;
}

/**
 * Softened color for a V-grade label (e.g. "V3").
 */
export function getSoftVGradeColor(vGrade: string | null | undefined, darkMode?: boolean): string | undefined {
  const color = getVGradeColor(vGrade);
  if (!color) {
    return undefined;
  }
  return softenColor(color, darkMode);
}

/**
 * Softened color for a Font-grade label (e.g. "6a", "7b+").
 */
export function getSoftFontGradeColor(fontGrade: string | null | undefined, darkMode?: boolean): string | undefined {
  const color = getFontGradeColor(fontGrade);
  if (!color) {
    return undefined;
  }
  return softenColor(color, darkMode);
}

/**
 * Softened color for a full difficulty string (e.g. "6a/V3", "V5"). Uses the
 * embedded V-grade when present.
 */
export function getSoftGradeColor(difficulty: string | null | undefined, darkMode?: boolean): string | undefined {
  const color = getGradeColor(difficulty);
  if (!color) {
    return undefined;
  }
  return softenColor(color, darkMode);
}

/**
 * Softened color for the user's selected display format. `'font'` reads the
 * Font part of the difficulty; `'v-grade'` (default) reads the V part.
 */
export function getSoftGradeColorByFormat(
  difficulty: string | null | undefined,
  format: GradeDisplayFormat,
  darkMode?: boolean,
): string | undefined {
  if (format === 'font') {
    // extractFontGrade returns uppercase (e.g. "7A+"); getFontGradeColor
    // normalizes via .toLowerCase() before the lookup, so no caller-side
    // case conversion is needed.
    return getSoftFontGradeColor(extractFontGrade(difficulty), darkMode);
  }
  return getSoftVGradeColor(extractVGrade(difficulty), darkMode);
}

// A Spraywall project can have a grade from attempts before its first
// send. Manufacturer grades alone still do not tell us whether it is sent.
export function isProjectClimb({
  boardName,
  ascensionistCount,
  gradeLabel,
  isDraft,
  statsKnown = true,
}: {
  boardName?: string | null;
  ascensionistCount?: number | null;
  gradeLabel: string | null | undefined;
  isDraft?: boolean | null;
  /**
   * False when the surface has no stats for the climb yet (an offline Kilter row
   * before the stats table synced): a blank grade there is missing data, not a
   * project. See {@link climbStatsKnown}.
   */
  statsKnown?: boolean;
}): boolean {
  if (isDraft === true || !statsKnown) {
    return false;
  }
  // MoonBoard often grades a problem at only one angle. The other can
  // already have sends even when there is no grade or estimate to show.
  if (boardName === 'moonboard' && (ascensionistCount ?? 0) > 0) {
    return false;
  }
  if (boardName === 'spray' && ascensionistCount === 0) {
    return true;
  }
  return (gradeLabel ?? '').trim() === '';
}

export function formatProjectGrade(project: string, grade?: string | null): string {
  return grade?.trim() ? `${project} · ${grade.trim()}` : project;
}

/**
 * Does this surface know the climb's stats? A spray climb always counts: it
 * gets its stats row when it is published, ungraded or not. Elsewhere it is the
 * `statsAngle` a search row carries (null when the climb has no stats row at
 * any angle, which is every row of an offline search before the stats synced;
 * absent on a queue item, which says nothing either way).
 */
export function climbStatsKnown(boardName: string | null | undefined, statsAngle: number | null | undefined): boolean {
  return boardName === 'spray' || statsAngle != null;
}

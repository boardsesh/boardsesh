import { spacing } from '../../theme/tokens';
import { textFontScale } from '../../theme/dynamic-type';
import type { TextVariant } from '../../theme/typography';

// A Discover card's fixed geometry (#8387), apart from the card so a shelf can
// size itself without importing the card and its art. The text under the art is
// guessed here too: a shelf's height is fixed before its cards draw, so it has to
// know how many lines the titles and grades will take.

/**
 * Discover's two card sizes: `large` (160pt, 2.2 on a phone) for the shelves
 * worth a look, `small` (104pt, 3.4 on a phone) for the long ones.
 */
export type PlaylistCardSize = 'small' | 'large';

export const PLAYLIST_CARD_ART: Record<PlaylistCardSize, number> = { small: 104, large: 160 };

/** A title wraps to two lines at most. A shelf reserves the second only when a title needs it. */
export const PLAYLIST_CARD_TITLE_LINES = 2;
/** Between the art and the title. */
export const PLAYLIST_CARD_ART_GAP = spacing[2];
/** Between the title and the muted line. */
export const PLAYLIST_CARD_TEXT_GAP = 2;
/** The muted line's type. */
export const PLAYLIST_CARD_MUTED_VARIANT: TextVariant = 'caption1';
/** Between the grade and what follows it, as `DiscoverMutedLineText` draws it. */
const MUTED_SEPARATOR = ' · ';

export function playlistCardTitleVariant(size: PlaylistCardSize): TextVariant {
  return size === 'large' ? 'subheadline' : 'footnote';
}

/** One style of type as it draws at the climber's text size. */
export type CardLineMetrics = { fontSize: number; lineHeight: number };

/** A card's two styles of type, scaled for the climber's text size. */
export type PlaylistCardMetrics = { title: CardLineMetrics; muted: CardLineMetrics };

/**
 * A card's type at the climber's text size. Each style grows on its own Dynamic
 * Type ramp on iOS (caption1 grows faster than `fontScale` from xLarge up), and
 * card text has no cap, so neither has the guess.
 */
export function playlistCardMetrics(
  size: PlaylistCardSize,
  fontScale: number,
  platform: string,
  styleOf: (variant: TextVariant) => CardLineMetrics,
): PlaylistCardMetrics {
  const scaled = (variant: TextVariant): CardLineMetrics => {
    const { fontSize, lineHeight } = styleOf(variant);
    const scale = textFontScale(variant, fontScale, platform);
    return { fontSize: fontSize * scale, lineHeight: lineHeight * scale };
  };
  return { title: scaled(playlistCardTitleVariant(size)), muted: scaled(PLAYLIST_CARD_MUTED_VARIANT) };
}

/**
 * Glyph advances in ems, rounded up from SF Pro Text semibold as Core Text lays
 * it out (Roboto is narrower; regular weight and the Display cut used from 20pt
 * up are narrower too). Capitals run 0.6-0.79em and digits 0.5-0.68, so each
 * class takes about its widest common glyph and the glyphs grades lean on get
 * their own. Most lower-case letters are narrower than their 0.62, so the guess
 * errs wide: a line it calls full may still have room, which costs a blank line;
 * the reverse would cut text.
 */
const LOWER_EM = 0.62;
const CAPITAL_EM = 0.8;
const DIGIT_EM = 0.67;
const GLYPH_EM_BY_CHARACTER: Readonly<Record<string, number>> = {
  ' ': 0.28,
  '\u2009': 0.2,
  '·': 0.3,
  '.': 0.28,
  ',': 0.28,
  "'": 0.24,
  '/': 0.32,
  '-': 0.36,
  '–': 0.6,
  '+': 0.68,
  '1': 0.52,
  V: 0.72,
  '°': 0.4,
  i: 0.28,
  j: 0.28,
  l: 0.28,
  I: 0.3,
  f: 0.36,
  t: 0.38,
  r: 0.42,
  m: 0.9,
  w: 0.82,
  M: 0.92,
  W: 1,
};
/**
 * From 28pt up SF Pro draws its Display cut, about 6% narrower per em than the
 * Text cut the table is measured from ("V10–V14" is 4.33em at 12pt, 4.08em at
 * 100pt). Without it a grade at the largest text sizes would wrap a line early.
 */
const DISPLAY_FROM = 28;
const DISPLAY_SCALE = 0.94;

/** One em at `fontSize`, in points. */
function emWidth(fontSize: number): number {
  return fontSize >= DISPLAY_FROM ? fontSize * DISPLAY_SCALE : fontSize;
}
/** A line can break after these, as it can after a space (UAX #14). */
const BREAK_AFTER = new Set([' ', ' ', '-', '–', '/']);
/** CJK and emoji: about 1em, and a line can break between any two. */
const WIDE_FROM = 0x2e80;

function glyphEm(glyph: string): number {
  const known = GLYPH_EM_BY_CHARACTER[glyph];
  if (known !== undefined) {
    return known;
  }
  const code = glyph.codePointAt(0) ?? 0;
  // Joiners and variation selectors draw nothing on their own.
  if (code === 0x200d || (code >= 0xfe00 && code <= 0xfe0f)) {
    return 0;
  }
  if (code >= WIDE_FROM) {
    return code >= 0x1f000 ? 1.3 : 1;
  }
  if (glyph >= 'A' && glyph <= 'Z') {
    return CAPITAL_EM;
  }
  if (glyph >= '0' && glyph <= '9') {
    return DIGIT_EM;
  }
  return LOWER_EM;
}

function isWide(glyph: string): boolean {
  return (glyph.codePointAt(0) ?? 0) >= WIDE_FROM;
}

/** About how wide `text` draws at `fontSize`, erring wide. */
export function estimateTextWidth(text: string, fontSize: number): number {
  let ems = 0;
  for (const glyph of text) {
    ems += glyphEm(glyph);
  }
  return ems * emWidth(fontSize);
}

/** `text` cut where a line may break: after a space or a dash, and around each wide glyph. */
function breakableWords(text: string): string[] {
  const words: string[] = [];
  let word = '';
  for (const glyph of text) {
    if (isWide(glyph) && word) {
      words.push(word);
      word = '';
    }
    word += glyph;
    if (BREAK_AFTER.has(glyph) || isWide(glyph)) {
      words.push(word);
      word = '';
    }
  }
  if (word) {
    words.push(word);
  }
  return words;
}

/** A word without its trailing space, which hangs past a line's end. */
function inkOf(word: string): string {
  return word.replace(/[  ]+$/, '');
}

/**
 * The largest font size at which every word of `text` fits a line `width`
 * wide, so none breaks mid-word. Infinity for no text. Errs small, as the
 * width estimate errs wide.
 */
export function largestUnbrokenFontSize(text: string, width: number): number {
  let widestEms = 0;
  for (const word of breakableWords(text)) {
    let ems = 0;
    for (const glyph of inkOf(word)) {
      ems += glyphEm(glyph);
    }
    widestEms = Math.max(widestEms, ems);
  }
  if (widestEms === 0) {
    return Infinity;
  }
  const display = width / (widestEms * DISPLAY_SCALE);
  return display >= DISPLAY_FROM ? display : width / widestEms;
}

/**
 * About how many lines `text` takes in a box `width` wide, breaking as iOS and
 * Android do: after a space or a dash, and inside a word too long for a line of
 * its own. 0 for no text.
 */
export function estimateLineCount(text: string, fontSize: number, width: number): number {
  if (!text) {
    return 0;
  }
  let lines = 1;
  let used = 0;
  for (const word of breakableWords(text)) {
    const advance = estimateTextWidth(word, fontSize);
    // A trailing space hangs past the line's end, so it never forces a break.
    const ink = estimateTextWidth(inkOf(word), fontSize);
    if (used + ink <= width) {
      used += advance;
      continue;
    }
    if (used > 0) {
      lines += 1;
      used = 0;
    }
    if (ink <= width) {
      used = advance;
      continue;
    }
    for (const glyph of word) {
      const glyphAdvance = glyphEm(glyph) * emWidth(fontSize);
      if (used > 0 && used + glyphAdvance > width) {
        lines += 1;
        used = 0;
      }
      used += glyphAdvance;
    }
  }
  return lines;
}

/** What a card prints under its art. */
export type PlaylistCardTextSource = {
  title: string;
  /** "V4–V6": never cut, so it wraps when the card is too narrow for it. */
  grade?: string | null;
  /** What follows the grade: the creator, the board or the angle. */
  detail?: string | null;
};

/** How a card lays its text out. */
export type PlaylistCardText = {
  /** 1 or 2. */
  titleLines: number;
  /** The muted line's lines: more than 1 only when the grade wraps; 0 when it shows nothing. */
  mutedLines: number;
  /** Whether what follows the grade fits beside it. */
  showDetail: boolean;
};

/**
 * One card's text (#8406). A 104pt card's muted line is the grade alone. A 160pt
 * card adds what follows the grade only when the whole line fits, so nothing is
 * cut to "MH49X…". The grade itself is never cut: past the card's width it wraps.
 * With no grade, the detail shows alone when it fits whole.
 */
export function playlistCardText(
  size: PlaylistCardSize,
  { title, grade, detail }: PlaylistCardTextSource,
  metrics: PlaylistCardMetrics,
): PlaylistCardText {
  const width = PLAYLIST_CARD_ART[size];
  const titleLines = Math.min(
    PLAYLIST_CARD_TITLE_LINES,
    Math.max(1, estimateLineCount(title, metrics.title.fontSize, width)),
  );
  const mutedSize = metrics.muted.fontSize;
  if (grade) {
    const gradeLines = estimateLineCount(grade, mutedSize, width);
    const showDetail =
      size === 'large' &&
      !!detail &&
      gradeLines === 1 &&
      estimateTextWidth(`${grade}${MUTED_SEPARATOR}${detail}`, mutedSize) <= width;
    return { titleLines, mutedLines: gradeLines, showDetail };
  }
  // No grade: the detail alone, when it fits whole.
  const showDetail = !!detail && estimateTextWidth(detail, mutedSize) <= width;
  return { titleLines, mutedLines: showDetail ? 1 : 0, showDetail };
}

/** The lines a shelf reserves under every card. */
export type PlaylistShelfLines = { titleLines: number; mutedLines: number };

/** Before a shelf has cards: one line of title and one muted line. */
export const PLAYLIST_SHELF_DEFAULT_LINES: PlaylistShelfLines = { titleLines: 1, mutedLines: 1 };

/**
 * The most lines any card on a shelf takes, so every card fits and no shelf
 * keeps a blank second title line that none of its titles needs.
 */
export function playlistShelfLines(
  size: PlaylistCardSize,
  sources: readonly PlaylistCardTextSource[],
  metrics: PlaylistCardMetrics,
): PlaylistShelfLines {
  if (sources.length === 0) {
    return PLAYLIST_SHELF_DEFAULT_LINES;
  }
  let titleLines = 1;
  let mutedLines = 0;
  for (const source of sources) {
    const text = playlistCardText(size, source, metrics);
    titleLines = Math.max(titleLines, text.titleLines);
    mutedLines = Math.max(mutedLines, text.mutedLines);
  }
  return { titleLines, mutedLines };
}

/** A shelf's height: the art, a gap, the title lines and, when any card has one, the muted lines. */
export function playlistShelfHeight(
  size: PlaylistCardSize,
  { titleLines, mutedLines }: PlaylistShelfLines,
  metrics: PlaylistCardMetrics,
): number {
  const muted = mutedLines > 0 ? PLAYLIST_CARD_TEXT_GAP + mutedLines * metrics.muted.lineHeight : 0;
  return PLAYLIST_CARD_ART[size] + PLAYLIST_CARD_ART_GAP + Math.ceil(titleLines * metrics.title.lineHeight + muted);
}

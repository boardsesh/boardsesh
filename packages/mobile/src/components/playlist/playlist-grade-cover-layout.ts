/**
 * Where a grade cover's type, climb plate and stamp sit (Discover covers,
 * round 4 C6, straightened in round 5). Pure: no React, no renderer, so the
 * geometry unit-tests.
 *
 * A grade cover is a diagonal gradient from the playlist's low grade colour to
 * its high one, a lockup top-left (the board's brand and angle, then the grade
 * range in big type) and one climb standing straight on the cover's bottom
 * edge, right-aligned. The plate never sits under the type: the range takes the
 * largest size that fits beside it, the range wraps to two lines, the plate
 * slides off the right edge, and only then does it shrink. A stamp (the
 * creator's face and the save count, bottom-left) is one more obstacle: the
 * type keeps clear of it and the plate keeps {@link GRADE_COVER_MARK_CLEARANCE}
 * from it.
 */

/** One surface's type sizes and margin, in points. Fixed sizes: a cover is artwork, not text. */
export type GradeCoverSpec = {
  /** From the cover's edges to the lockup (and the emoji). */
  margin: number;
  /** The kicker ("KILTER 40°"). */
  kicker: number;
  /** The range's sizes, largest first. */
  ladder: readonly number[];
  /** The playlist's emoji, top-right; 0 draws none. */
  emoji: number;
  /** The plate's height as a share of the cover's, largest first. */
  plateShares: readonly number[];
};

export type GradeCoverSurface = 'card160' | 'card104' | 'detail' | 'hero';

/** A square card's plate: a little shorter than the hero's, so the range keeps its size beside it. */
export const GRADE_COVER_CARD_PLATE_SHARES = [0.85, 0.78, 0.72, 0.66, 0.6, 0.55] as const;
/** The wide hero's plate, largest first. */
export const GRADE_COVER_HERO_PLATE_SHARES = [0.92, 0.85, 0.78, 0.72, 0.66] as const;

export const GRADE_COVER_SPECS: Readonly<Record<GradeCoverSurface, GradeCoverSpec>> = {
  card104: { margin: 8, kicker: 8, ladder: [36, 28, 23], emoji: 12, plateShares: GRADE_COVER_CARD_PLATE_SHARES },
  card160: { margin: 12, kicker: 10, ladder: [56, 44, 36, 30], emoji: 16, plateShares: GRADE_COVER_CARD_PLATE_SHARES },
  detail: { margin: 16, kicker: 13, ladder: [84, 66, 54], emoji: 22, plateShares: GRADE_COVER_CARD_PLATE_SHARES },
  hero: { margin: 16, kicker: 13, ladder: [104, 82, 66], emoji: 0, plateShares: GRADE_COVER_HERO_PLATE_SHARES },
};

/** The least gap, in points, between a stamp and the plate. */
export const GRADE_COVER_MARK_CLEARANCE = 4;
/** Where the plate's right edge sits first: in by the margin, half of it, then flush, as shares of the margin. */
const RIGHT_INSETS: readonly number[] = [1, 0.5, 0];
/** Tried only when the range fits beside no plate inside the cover, even stacked: how much of its width runs off the right edge. */
const RIGHT_BLEEDS: readonly number[] = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3];
/**
 * How much of the plate's height runs off the bottom edge: a little, so its
 * lower corners leave the cover, down to none (it sits on the edge) when a lit
 * hold near the board's foot would be cut.
 */
const BOTTOM_BLEEDS: readonly number[] = [0.08, 0.04, 0];
/** A lit hold stays this far inside the cover's visible edge, in points. */
const LIGHT_INSET = 2;
/**
 * When no placement keeps every lit hold in view, a later (smaller, or
 * stacked) placement wins only if it shows at least this many more points of
 * the worst-cut hold: about one hold's width on a 160pt card.
 */
const LIGHT_GAIN = 3;

/** The range's letter spacing: tight, as display type is set. */
export const rangeLetterSpacing = (fontSize: number) => -fontSize * 0.03;
export const rangeLineHeight = (fontSize: number) => Math.round(fontSize * 1.02);
export const kickerLineHeight = (fontSize: number) => Math.round(fontSize * 1.18);
export const KICKER_LETTER_SPACING = 0.6;
/** The emoji's box: a little wider and taller than its size, as the system draws it. */
export const emojiLineHeight = (fontSize: number) => Math.round(fontSize * 1.25);

// Heavy (900) system type, in ems per glyph. Measured off SF Pro Heavy and
// rounded up, so an estimate errs wide and a fitted range never meets the plate.
const GLYPH_EMS: Readonly<Record<string, number>> = {
  V: 0.7,
  '–': 0.56,
  '+': 0.62,
  ' ': 0.28,
  ' ': 0.12,
  '°': 0.4,
  A: 0.74,
  B: 0.7,
  C: 0.72,
  D: 0.72,
  E: 0.62,
  I: 0.3,
  K: 0.72,
  L: 0.58,
  M: 0.86,
  N: 0.74,
  O: 0.76,
  R: 0.68,
  S: 0.64,
  T: 0.62,
  W: 0.96,
};
const DIGIT_EMS = 0.64;
const OTHER_EMS = 0.66;

/** A width for one line of heavy system type, from a per-glyph table plus 4%. Errs wide. */
export function heavyTextWidth(text: string, fontSize: number, letterSpacing: number): number {
  let ems = 0;
  let glyphs = 0;
  for (const char of text) {
    ems += GLYPH_EMS[char] ?? (/\d/.test(char) ? DIGIT_EMS : OTHER_EMS);
    glyphs += 1;
  }
  return (ems * fontSize + letterSpacing * glyphs) * 1.04;
}

/** What a cover prints for its grades: one line, and the two ends to stack when it wraps. */
export type GradeCoverRange = {
  /** "V3–V10", "V3+ – V6" (thin spaces when an end carries a "+"), or one grade, "V4". */
  line: string;
  /** Low over high, no dash; null for one grade. */
  stacked: readonly [string, string] | null;
};

const RANGE_DASH = '–';
const SPACED_RANGE_DASH = ' – ';

/**
 * A cover's range from the two ends as the climber reads them ("V3", "6C+").
 * One grade when both ends read the same or one is missing; null when neither
 * is there. The dash follows the app's grade bands: thin spaces round it when an
 * end carries a "+", so "V3+–V6" doesn't read as "V3 +–".
 */
export function gradeCoverRange(
  low: string | null | undefined,
  high: string | null | undefined,
): GradeCoverRange | null {
  if (!low || !high) {
    const only = low || high;
    return only ? { line: only, stacked: null } : null;
  }
  if (low === high) {
    return { line: low, stacked: null };
  }
  const dash = low.endsWith('+') || high.endsWith('+') ? SPACED_RANGE_DASH : RANGE_DASH;
  return { line: `${low}${dash}${high}`, stacked: [low, high] };
}

export type Box = { x: number; y: number; w: number; h: number };

/** A lit hold on its board: its centre and radius as shares of the board's width and height. */
export type CoverLight = { u: number; v: number; r: number };

/** The plate's frame: a View this size, standing straight. */
export type GradeCoverPlate = { left: number; top: number; width: number; height: number };

export type GradeCoverLayout = {
  fontSize: number;
  /** One line, or low over high. */
  lines: readonly string[];
  /** Null: no climb to draw, or no room for one beside the type. */
  plate: GradeCoverPlate | null;
};

/** Whether two boxes share any area (touching edges do not). */
export function boxesOverlap(first: Box, second: Box): boolean {
  return (
    first.x < second.x + second.w &&
    second.x < first.x + first.w &&
    first.y < second.y + second.h &&
    second.y < first.y + first.h
  );
}

/** A box grown by `by` points on every side. */
export function growBox(box: Box, by: number): Box {
  return { x: box.x - by, y: box.y - by, w: box.w + by * 2, h: box.h + by * 2 };
}

/** The plate's frame as a box. */
export function plateBox(plate: GradeCoverPlate): Box {
  return { x: plate.left, y: plate.top, w: plate.width, h: plate.height };
}

/**
 * How far, in points, the worst lit hold pokes past the cover's visible edge
 * (or comes within {@link LIGHT_INSET} of it). 0: every lit hold is in view.
 */
function lightsOverflow(
  lights: readonly CoverLight[],
  plate: GradeCoverPlate,
  coverWidth: number,
  coverHeight: number,
): number {
  let worst = 0;
  for (const light of lights) {
    const x = plate.left + light.u * plate.width;
    const y = plate.top + light.v * plate.height;
    const radius = light.r * plate.width + LIGHT_INSET;
    worst = Math.max(worst, radius - x, radius - y, x + radius - coverWidth, y + radius - coverHeight);
  }
  return worst;
}

export type GradeCoverLayoutInput = {
  width: number;
  height: number;
  spec: GradeCoverSpec;
  /** "KILTER 40°", as drawn (upper case). */
  kicker: string;
  range: GradeCoverRange;
  /** The plate's board, width over height; null draws no plate. */
  aspect: number | null;
  /** The climb's lit holds, kept inside the visible part of the plate when any placement allows. */
  lights?: readonly CoverLight[] | null;
  hasEmoji: boolean;
  /** Marks on the gradient (the stamp): the type keeps clear of them, the plate keeps 4pt from them. */
  marks?: readonly Box[];
};

type TextCandidate = { fontSize: number; lines: readonly string[] };

/**
 * The range's size and lines, and the plate's frame. In order of preference:
 * the plate at full size with every lit hold in view, the range on one line at
 * the largest size that fits beside it, the range stacked, the plate off the
 * right edge, and only then a smaller plate. When no placement keeps every lit
 * hold in view, the one that cuts the least off them. With no room at all, no
 * plate.
 */
export function layoutGradeCover({
  width,
  height,
  spec,
  kicker,
  range,
  aspect,
  lights,
  hasEmoji,
  marks = [],
}: GradeCoverLayoutInput): GradeCoverLayout {
  const { margin } = spec;
  const top = margin - 2;
  const kickerLine = kickerLineHeight(spec.kicker);
  const gap = Math.max(4, (6 * height) / 160);
  const emojiBox: Box | null =
    hasEmoji && spec.emoji > 0
      ? {
          x: width - (margin - 2) - spec.emoji * 1.1,
          y: margin - 4,
          w: spec.emoji * 1.1,
          h: emojiLineHeight(spec.emoji),
        }
      : null;
  const kickerBox: Box = {
    x: margin,
    y: top,
    w: heavyTextWidth(kicker, spec.kicker, KICKER_LETTER_SPACING),
    h: kickerLine,
  };
  const textBox = ({ fontSize, lines }: TextCandidate): Box => ({
    x: margin,
    y: top + kickerLine,
    w: Math.max(...lines.map((line) => heavyTextWidth(line, fontSize, rangeLetterSpacing(fontSize)))),
    h: rangeLineHeight(fontSize) * lines.length,
  });

  const oneLine: TextCandidate[] = spec.ladder.map((fontSize) => ({ fontSize, lines: [range.line] }));
  const stacked: TextCandidate[] = range.stacked
    ? spec.ladder.map((fontSize) => ({ fontSize, lines: range.stacked ?? [] }))
    : [];
  // The type alone fits the cover: inside the margins, above the bottom edge, and clear of the emoji and the marks.
  const fitsAlone = (candidate: TextCandidate) => {
    const box = textBox(candidate);
    if (box.x + box.w > width - margin) {
      return false;
    }
    if (box.y + box.h > height - margin / 2) {
      return false;
    }
    if (marks.some((mark) => boxesOverlap(box, mark))) {
      return false;
    }
    return !emojiBox || !boxesOverlap(box, emojiBox);
  };
  const fittingOneLine = oneLine.filter(fitsAlone);
  const fittingStacked = stacked.filter(fitsAlone);
  const smallest = stacked[stacked.length - 1] ?? oneLine[oneLine.length - 1];
  // With no plate beside it, the largest size that fits, on one line on a tie.
  const largest = [fittingOneLine[0], fittingStacked[0]].reduce<TextCandidate | undefined>(
    (best, candidate) => (candidate && (!best || candidate.fontSize > best.fontSize) ? candidate : best),
    undefined,
  );
  const alone = largest ?? smallest;

  if (aspect === null || !(aspect > 0)) {
    return { ...alone, plate: null };
  }

  const fixed = [kickerBox, ...(emojiBox ? [emojiBox] : [])];
  const markObstacles = marks.map((mark) => growBox(mark, GRADE_COVER_MARK_CLEARANCE));
  // Right-aligned inside the cover first; off the right edge only when the range fits no other way.
  const passes = [
    RIGHT_INSETS.map((inset) => () => width - margin * inset),
    RIGHT_BLEEDS.map((bleed) => (plateWidth: number) => width + plateWidth * bleed),
  ];
  // The range stacks before the plate leaves the cover's side.
  const groups = passes.flatMap((rights) =>
    [fittingOneLine, fittingStacked].map((candidates) => ({ rights, candidates })),
  );
  // With lit holds, the first placement that keeps them all in view; failing
  // that, the one that cuts the least off the worst of them. A later placement
  // has to win by LIGHT_GAIN, so a sliver doesn't cost the type its size.
  let best: { layout: GradeCoverLayout; overflow: number } | null = null;
  for (const share of spec.plateShares) {
    const plateHeight = height * share;
    const plateWidth = plateHeight * aspect;
    for (const { rights, candidates } of groups) {
      for (const candidate of candidates) {
        const obstacles = [...[...fixed, textBox(candidate)].map((box) => growBox(box, gap)), ...markObstacles];
        for (const right of rights) {
          for (const bleed of BOTTOM_BLEEDS) {
            const plate: GradeCoverPlate = {
              left: right(plateWidth) - plateWidth,
              top: height + plateHeight * bleed - plateHeight,
              width: plateWidth,
              height: plateHeight,
            };
            const frame = plateBox(plate);
            if (obstacles.some((box) => boxesOverlap(frame, box))) {
              continue;
            }
            const layout: GradeCoverLayout = { ...candidate, plate };
            if (!lights?.length) {
              return layout;
            }
            const overflow = lightsOverflow(lights, plate, width, height);
            if (overflow <= 0) {
              return layout;
            }
            if (!best || overflow < best.overflow - LIGHT_GAIN) {
              best = { layout, overflow };
            }
          }
        }
      }
    }
  }
  return best?.layout ?? { ...alone, plate: null };
}

/**
 * A cover with a stamp, or without it when the stamp would cost too much: it
 * stays only while the range keeps the plate beside it and stays at the
 * ladder's second size or larger (or at the size it would take anyway). A
 * dropped stamp leaves the cover exactly as it was without one.
 */
export function layoutGradeCoverWithMark(
  input: Omit<GradeCoverLayoutInput, 'marks'>,
  mark: Box | null,
): { layout: GradeCoverLayout; markKept: boolean } {
  const without = layoutGradeCover(input);
  if (!mark) {
    return { layout: without, markKept: false };
  }
  const withMark = layoutGradeCover({ ...input, marks: [mark] });
  const floor = Math.min(without.fontSize, input.spec.ladder[1] ?? without.fontSize);
  const plateLost = Boolean(without.plate) && !withMark.plate;
  if (withMark.fontSize >= floor && !plateLost) {
    return { layout: withMark, markKept: true };
  }
  return { layout: without, markKept: false };
}

/** The 56pt quick tile: no plate, only the grades. */
export type GradeTileLayout =
  | { kind: 'line'; text: string; fontSize: number }
  | { kind: 'corners'; low: string; high: string; fontSize: number }
  | { kind: 'none' };

/** The tile's room for a line of type: its width less two 3pt insets. */
export const GRADE_TILE_TEXT_WIDTH = 50;
/** The one-line sizes the tile tries; below 18pt the range goes to the corners. */
export const GRADE_TILE_LINE_SIZES = [22, 20, 18] as const;
/** The two corner grades' size, and how far they sit in from the tile's sides. */
export const GRADE_TILE_CORNER_SIZE = 17;
export const GRADE_TILE_CORNER_INSET = 6;
export const GRADE_TILE_LETTER_SPACING = -0.5;

/**
 * The quick tile's grades: the range (or one grade) on one line, centred, if it
 * fits at 18pt or more; else the low grade top-left and the high grade
 * bottom-right at 17pt, a line apart, so they never touch.
 */
export function layoutGradeTile(range: GradeCoverRange | null, textWidth = GRADE_TILE_TEXT_WIDTH): GradeTileLayout {
  if (!range) {
    return { kind: 'none' };
  }
  for (const fontSize of GRADE_TILE_LINE_SIZES) {
    if (heavyTextWidth(range.line, fontSize, GRADE_TILE_LETTER_SPACING) <= textWidth) {
      return { kind: 'line', text: range.line, fontSize };
    }
  }
  if (!range.stacked) {
    // One grade too wide for 18pt: the smallest size, shrunk to fit as it draws.
    return { kind: 'line', text: range.line, fontSize: GRADE_TILE_LINE_SIZES[GRADE_TILE_LINE_SIZES.length - 1] };
  }
  return { kind: 'corners', low: range.stacked[0], high: range.stacked[1], fontSize: GRADE_TILE_CORNER_SIZE };
}

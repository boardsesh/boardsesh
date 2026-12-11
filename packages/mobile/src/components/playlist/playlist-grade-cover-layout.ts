/**
 * Where a grade cover's type and climb plate sit (Discover covers, round 4,
 * direction C6). Pure: no React, no renderer, so the geometry unit-tests.
 *
 * A grade cover is a diagonal gradient from the playlist's low grade colour to
 * its high one, a lockup top-left (the board's brand and angle, then the grade
 * range in big type) and one climb on a plate tilted 15°, bleeding off the
 * right edge. The wide hero stands its plate upright instead, right-aligned and
 * running off the bottom edge, so no wedge of empty ground shows under it. The
 * plate never sits under the type: the range takes the largest size that fits
 * beside it, the plate slides right, the range wraps to two lines, and only
 * then does the plate shrink, to two thirds of the cover's height at the least.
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
  /** Tilted: turned 15° and floating, off the right edge. Upright: straight, off the bottom edge. */
  plate: 'tilted' | 'upright';
};

export type GradeCoverSurface = 'card160' | 'card104' | 'detail' | 'hero';

export const GRADE_COVER_SPECS: Readonly<Record<GradeCoverSurface, GradeCoverSpec>> = {
  card104: { margin: 8, kicker: 8, ladder: [36, 28, 23], emoji: 12, plate: 'tilted' },
  card160: { margin: 12, kicker: 10, ladder: [56, 44, 36, 30], emoji: 16, plate: 'tilted' },
  detail: { margin: 16, kicker: 13, ladder: [84, 66, 54], emoji: 22, plate: 'tilted' },
  hero: { margin: 16, kicker: 13, ladder: [104, 82, 66], emoji: 0, plate: 'upright' },
};

/** The plate's turn, counter-clockwise on screen. */
export const GRADE_COVER_PLATE_ANGLE = 15;
/** The plate's height as a share of the cover's: the full size, then the two steps down. */
export const GRADE_COVER_PLATE_SHARES = [0.75, 0.7, 0.66] as const;
/** Where the plate's centre sits, as a share of the cover's height: raised a little above the middle. */
export const GRADE_COVER_PLATE_CENTRES = [0.57, 0.6] as const;
/** The most of the plate's area the cover's bottom edge may cut off. */
export const GRADE_COVER_MAX_BOTTOM_CLIP = 0.02;
/**
 * How much of the plate's turned box hangs off the right edge: a modest bleed
 * first (more of the board shows), a wider one only when no range size fits.
 */
const PLATE_BLEEDS: readonly (readonly number[])[] = [
  [0.15, 0.175, 0.2, 0.225, 0.25],
  [0.275, 0.3, 0.325, 0.35, 0.375, 0.4, 0.425, 0.45],
];
/**
 * Tried last, and only for a climb with lit holds: a square board's holds
 * run to its right edge, which even a modest bleed cuts off. The box's corner
 * still leaves the cover, so the plate keeps running off the edge.
 */
const LIGHT_BLEEDS: readonly number[] = [0.125, 0.1, 0.075, 0.05, 0.025, 0];
/** The upright plate's height as a share of the cover's, largest first. */
export const GRADE_COVER_UPRIGHT_PLATE_SHARES = [0.92, 0.85, 0.78, 0.72, 0.66] as const;
/** Where the upright plate's right edge sits first: in by the margin, half of it, then flush, as shares of the margin. */
const UPRIGHT_RIGHT_INSETS: readonly number[] = [1, 0.5, 0];
/** Tried only when the range fits beside no plate inside the cover, even stacked: how much of its width runs off the right edge. */
const UPRIGHT_RIGHT_BLEEDS: readonly number[] = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3];
/**
 * How much of the upright plate's height runs off the bottom edge: a little,
 * so its lower corners leave the cover, down to none (it sits on the edge) when
 * a lit hold near the board's foot would be cut.
 */
const UPRIGHT_BOTTOM_BLEEDS: readonly number[] = [0.08, 0.04, 0];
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
  if (low === high) return { line: low, stacked: null };
  const dash = low.endsWith('+') || high.endsWith('+') ? SPACED_RANGE_DASH : RANGE_DASH;
  return { line: `${low}${dash}${high}`, stacked: [low, high] };
}

export type Box = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };

/** A lit hold on its board: its centre and radius as shares of the board's width and height. */
export type CoverLight = { u: number; v: number; r: number };

/** The plate's frame before it turns: a View this size, turned about its centre by `-angle` degrees. */
export type GradeCoverPlate = { left: number; top: number; width: number; height: number; angle: number };

export type GradeCoverLayout = {
  fontSize: number;
  /** One line, or low over high. */
  lines: readonly string[];
  /** Null: no climb to draw, or no room for one beside the type. */
  plate: GradeCoverPlate | null;
};

/** The turned plate's corners, counter-clockwise on screen by `angle` degrees. */
export function plateCorners(cx: number, cy: number, width: number, height: number, angle: number): Point[] {
  return [
    [-width / 2, -height / 2],
    [width / 2, -height / 2],
    [width / 2, height / 2],
    [-width / 2, height / 2],
  ].map(([dx, dy]) => turn(cx, cy, dx, dy, angle));
}

function turn(cx: number, cy: number, dx: number, dy: number, angle: number): Point {
  const radians = (-angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

function boxCorners(box: Box): Point[] {
  return [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h },
    { x: box.x, y: box.y + box.h },
  ];
}

/** Separating-axis test for two convex quads. */
export function quadsOverlap(first: readonly Point[], second: readonly Point[]): boolean {
  for (const shape of [first, second]) {
    for (let index = 0; index < shape.length; index += 1) {
      const start = shape[index];
      const end = shape[(index + 1) % shape.length];
      const axis = { x: -(end.y - start.y), y: end.x - start.x };
      const project = (points: readonly Point[]) => points.map((point) => point.x * axis.x + point.y * axis.y);
      const one = project(first);
      const two = project(second);
      if (Math.max(...one) < Math.min(...two) || Math.max(...two) < Math.min(...one)) return false;
    }
  }
  return true;
}

function polygonArea(points: readonly Point[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    area += start.x * end.y - end.x * start.y;
  }
  return Math.abs(area) / 2;
}

/** The share of a convex quad's area below `bottom` (Sutherland–Hodgman against one edge). */
export function shareBelow(quad: readonly Point[], bottom: number): number {
  const kept: Point[] = [];
  for (let index = 0; index < quad.length; index += 1) {
    const current = quad[index];
    const next = quad[(index + 1) % quad.length];
    const currentIn = current.y <= bottom;
    const nextIn = next.y <= bottom;
    if (currentIn) kept.push(current);
    if (currentIn !== nextIn) {
      const share = (bottom - current.y) / (next.y - current.y);
      kept.push({ x: current.x + (next.x - current.x) * share, y: bottom });
    }
  }
  const total = polygonArea(quad);
  return total === 0 ? 0 : 1 - polygonArea(kept) / total;
}

/**
 * How far, in points, the worst lit hold pokes past the cover's visible edge
 * (or comes within {@link LIGHT_INSET} of it). 0: every lit hold is in view.
 */
function lightsOverflow(
  lights: readonly CoverLight[],
  plate: { cx: number; cy: number; width: number; height: number },
  angle: number,
  coverWidth: number,
  coverHeight: number,
): number {
  let worst = 0;
  for (const light of lights) {
    const centre = turn(plate.cx, plate.cy, (light.u - 0.5) * plate.width, (light.v - 0.5) * plate.height, angle);
    const radius = light.r * plate.width + LIGHT_INSET;
    worst = Math.max(
      worst,
      radius - centre.x,
      radius - centre.y,
      centre.x + radius - coverWidth,
      centre.y + radius - coverHeight,
    );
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
  /** A tilted plate's turn; an upright plate ignores it. */
  angle?: number;
};

type TextCandidate = { fontSize: number; lines: readonly string[] };

/**
 * The range's size and lines, and the plate's frame. In order of preference:
 * the plate at full size with every lit hold in view, the range on one line at
 * the largest size that fits beside it, a wider bleed, the range stacked, and
 * only then a smaller plate. When no placement keeps every lit hold in view,
 * the one that cuts the least off them. With no room at all, no plate.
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
  angle = GRADE_COVER_PLATE_ANGLE,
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
  // The type alone fits the cover: inside the margins, above the bottom edge, and clear of the emoji.
  const fitsAlone = (candidate: TextCandidate) => {
    const box = textBox(candidate);
    if (box.x + box.w > width - margin) return false;
    if (box.y + box.h > height - margin / 2) return false;
    return !emojiBox || !quadsOverlap(boxCorners(box), boxCorners(emojiBox));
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

  if (aspect === null || !(aspect > 0)) return { ...alone, plate: null };

  const fixed = [kickerBox, ...(emojiBox ? [emojiBox] : [])];
  const upright = spec.plate === 'upright';
  const plateAngle = upright ? 0 : angle;
  const radians = (plateAngle * Math.PI) / 180;
  const shares: readonly number[] = upright ? GRADE_COVER_UPRIGHT_PLATE_SHARES : GRADE_COVER_PLATE_SHARES;

  const hasLights = Boolean(lights?.length);
  // A pass is a run of plate centres, best first, for one plate size.
  type Pass = (plateWidth: number, plateHeight: number, boxWidth: number) => Point[];
  const passes: Pass[] = upright
    ? // Right-aligned inside the cover first; off the right edge only when the range fits no other way.
      [
        UPRIGHT_RIGHT_INSETS.map((inset) => () => width - margin * inset),
        UPRIGHT_RIGHT_BLEEDS.map((bleed) => (plateWidth: number) => width + plateWidth * bleed),
      ].map(
        (rights) => (plateWidth, plateHeight) =>
          rights.flatMap((right) =>
            UPRIGHT_BOTTOM_BLEEDS.map((bleed) => ({
              x: right(plateWidth) - plateWidth / 2,
              y: height + plateHeight * bleed - plateHeight / 2,
            })),
          ),
      )
    : (hasLights ? [...PLATE_BLEEDS, LIGHT_BLEEDS] : PLATE_BLEEDS).map(
        (bleeds) => (_plateWidth, _plateHeight, boxWidth) =>
          GRADE_COVER_PLATE_CENTRES.flatMap((centre) =>
            bleeds.map((bleed) => ({ x: width + boxWidth * bleed - boxWidth / 2, y: height * centre })),
          ),
      );
  // A tilted plate: every one-line size at every bleed before the range stacks.
  // An upright plate: the range stacks before the plate leaves the cover's side.
  const groups = upright
    ? passes.flatMap((pass) => [fittingOneLine, fittingStacked].map((candidates) => ({ pass, candidates })))
    : [fittingOneLine, fittingStacked].flatMap((candidates) => passes.map((pass) => ({ pass, candidates })));
  // With lit holds, the first placement that keeps them all in view; failing
  // that, the one that cuts the least off the worst of them. A later placement
  // has to win by LIGHT_GAIN, so a sliver doesn't cost the type its size.
  let best: { layout: GradeCoverLayout; overflow: number } | null = null;
  for (const share of shares) {
    const plateHeight = height * share;
    const plateWidth = plateHeight * aspect;
    const boxWidth = plateWidth * Math.cos(radians) + plateHeight * Math.sin(radians);
    for (const { pass, candidates } of groups) {
      const centres = pass(plateWidth, plateHeight, boxWidth);
      for (const candidate of candidates) {
        const obstacles = [...fixed, textBox(candidate)].map((box) =>
          boxCorners({ x: box.x - gap, y: box.y - gap, w: box.w + gap * 2, h: box.h + gap * 2 }),
        );
        for (const { x: cx, y: cy } of centres) {
          const quad = plateCorners(cx, cy, plateWidth, plateHeight, plateAngle);
          // A tilted plate floats; an upright one runs off the bottom edge on purpose.
          if (!upright && shareBelow(quad, height) > GRADE_COVER_MAX_BOTTOM_CLIP) continue;
          if (obstacles.some((box) => quadsOverlap(quad, box))) continue;
          const layout: GradeCoverLayout = {
            ...candidate,
            plate: {
              left: cx - plateWidth / 2,
              top: cy - plateHeight / 2,
              width: plateWidth,
              height: plateHeight,
              angle: plateAngle,
            },
          };
          if (!lights?.length) return layout;
          const overflow = lightsOverflow(
            lights,
            { cx, cy, width: plateWidth, height: plateHeight },
            plateAngle,
            width,
            height,
          );
          if (overflow <= 0) return layout;
          if (!best || overflow < best.overflow - LIGHT_GAIN) best = { layout, overflow };
        }
      }
    }
  }
  return best?.layout ?? { ...alone, plate: null };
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
  if (!range) return { kind: 'none' };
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

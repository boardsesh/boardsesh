import { describe, expect, it } from 'vitest';
import {
  GRADE_COVER_MAX_BOTTOM_CLIP,
  GRADE_COVER_PLATE_ANGLE,
  GRADE_COVER_SPECS,
  GRADE_COVER_UPRIGHT_PLATE_SHARES,
  GRADE_TILE_CORNER_SIZE,
  GRADE_TILE_TEXT_WIDTH,
  KICKER_LETTER_SPACING,
  gradeCoverRange,
  heavyTextWidth,
  kickerLineHeight,
  layoutGradeCover,
  layoutGradeTile,
  plateCorners,
  quadsOverlap,
  rangeLetterSpacing,
  rangeLineHeight,
  shareBelow,
  type CoverLight,
  type GradeCoverLayout,
  type GradeCoverSurface,
} from '../playlist-grade-cover-layout';

/** Kilter Homewall 7x10 is about 0.78 wide per tall; the 12x12 boards are square. */
const HOMEWALL_7X10 = 0.78;
const SQUARE_12X12 = 1;
const SIZES: Record<GradeCoverSurface, { width: number; height: number }> = {
  card104: { width: 104, height: 104 },
  card160: { width: 160, height: 160 },
  detail: { width: 240, height: 240 },
  hero: { width: 370, height: 180 },
};

function textBoxes(surface: GradeCoverSurface, kicker: string, layout: GradeCoverLayout) {
  const spec = GRADE_COVER_SPECS[surface];
  const top = spec.margin - 2;
  const kickerLine = kickerLineHeight(spec.kicker);
  return [
    { x: spec.margin, y: top, w: heavyTextWidth(kicker, spec.kicker, KICKER_LETTER_SPACING), h: kickerLine },
    {
      x: spec.margin,
      y: top + kickerLine,
      w: Math.max(
        ...layout.lines.map((line) => heavyTextWidth(line, layout.fontSize, rangeLetterSpacing(layout.fontSize))),
      ),
      h: rangeLineHeight(layout.fontSize) * layout.lines.length,
    },
  ];
}

function corners(box: { x: number; y: number; w: number; h: number }) {
  return [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h },
    { x: box.x, y: box.y + box.h },
  ];
}

function plateQuad(layout: GradeCoverLayout) {
  const plate = layout.plate;
  if (!plate) throw new Error('no plate');
  return plateCorners(
    plate.left + plate.width / 2,
    plate.top + plate.height / 2,
    plate.width,
    plate.height,
    plate.angle,
  );
}

const TILTED: GradeCoverSurface[] = ['card104', 'card160', 'detail'];
const SMALLEST_UPRIGHT_SHARE = GRADE_COVER_UPRIGHT_PLATE_SHARES[GRADE_COVER_UPRIGHT_PLATE_SHARES.length - 1];

describe('gradeCoverRange', () => {
  it('joins two grades with an en dash and stacks them without one', () => {
    expect(gradeCoverRange('V3', 'V10')).toEqual({ line: 'V3–V10', stacked: ['V3', 'V10'] });
    expect(gradeCoverRange('6C', '7A+')).toEqual({ line: '6C – 7A+', stacked: ['6C', '7A+'] });
  });

  it('prints one grade when both ends read the same or one is missing', () => {
    expect(gradeCoverRange('V4', 'V4')).toEqual({ line: 'V4', stacked: null });
    expect(gradeCoverRange(null, 'V6')).toEqual({ line: 'V6', stacked: null });
    expect(gradeCoverRange(null, null)).toBeNull();
  });
});

describe('layoutGradeCover', () => {
  const ranges = [
    gradeCoverRange('V4', 'V8'),
    gradeCoverRange('V3', 'V10'),
    gradeCoverRange('V10', 'V14'),
    gradeCoverRange('6C', '7A+'),
    gradeCoverRange('V4', 'V4'),
  ].flatMap((range) => (range ? [range] : []));

  it('never puts the plate under the type, and never cuts more than 2% off its bottom', () => {
    for (const surface of TILTED) {
      for (const aspect of [HOMEWALL_7X10, SQUARE_12X12]) {
        for (const range of ranges) {
          for (const hasEmoji of [false, true]) {
            const { width, height } = SIZES[surface];
            const kicker = 'KILTER 40°';
            const layout = layoutGradeCover({
              width,
              height,
              spec: GRADE_COVER_SPECS[surface],
              kicker,
              range,
              aspect,
              hasEmoji,
            });
            expect(layout.plate, `${surface} ${aspect} ${range.line}`).not.toBeNull();
            expect(layout.plate?.angle).toBe(GRADE_COVER_PLATE_ANGLE);
            const quad = plateQuad(layout);
            for (const box of textBoxes(surface, kicker, layout)) {
              expect(quadsOverlap(quad, corners(box)), `${surface} ${range.line}`).toBe(false);
            }
            expect(shareBelow(quad, height)).toBeLessThanOrEqual(GRADE_COVER_MAX_BOTTOM_CLIP);
            // Two thirds of the cover's height at the least, raised above the middle.
            expect(layout.plate?.height ?? 0).toBeGreaterThanOrEqual(height * 0.66 - 0.01);
            // It bleeds off the right edge.
            expect(Math.max(...quad.map((point) => point.x))).toBeGreaterThan(width);
          }
        }
      }
    }
  });

  it('stands the hero’s plate upright on the bottom edge, right-aligned, clear of the type', () => {
    const { width, height } = SIZES.hero;
    for (const aspect of [HOMEWALL_7X10, SQUARE_12X12, 0.84]) {
      for (const range of ranges) {
        for (const kicker of ['KILTER 40°', 'MOONBOARD 40°']) {
          const layout = layoutGradeCover({
            width,
            height,
            spec: GRADE_COVER_SPECS.hero,
            kicker,
            range,
            aspect,
            hasEmoji: false,
          });
          const label = `${aspect} ${range.line}`;
          const plate = layout.plate;
          expect(plate, label).not.toBeNull();
          if (!plate) continue;
          expect(plate.angle, label).toBe(0);
          // It touches or crosses the bottom edge: no ground shows under it.
          expect(plate.top + plate.height, label).toBeGreaterThanOrEqual(height);
          // Its top stays inside the cover.
          expect(plate.top, label).toBeGreaterThanOrEqual(0);
          // Right-aligned: its right edge sits on the margin's line or past it.
          expect(plate.left + plate.width, label).toBeGreaterThanOrEqual(width - GRADE_COVER_SPECS.hero.margin);
          expect(plate.height, label).toBeGreaterThanOrEqual(height * SMALLEST_UPRIGHT_SHARE - 0.01);
          const quad = plateQuad(layout);
          for (const box of textBoxes('hero', kicker, layout)) {
            expect(quadsOverlap(quad, corners(box)), label).toBe(false);
            // The type itself stays above the bottom edge.
            expect(box.y + box.h, label).toBeLessThanOrEqual(height);
          }
        }
      }
    }
  });

  it('keeps the range on one line at the largest size beside the plate, and stacks it only when it must', () => {
    const hero = layoutGradeCover({
      ...SIZES.hero,
      spec: GRADE_COVER_SPECS.hero,
      kicker: 'KILTER 40°',
      range: { line: 'V4–V8', stacked: ['V4', 'V8'] },
      aspect: HOMEWALL_7X10,
      hasEmoji: false,
    });
    expect(hero.lines).toEqual(['V4–V8']);

    const card = layoutGradeCover({
      ...SIZES.card160,
      spec: GRADE_COVER_SPECS.card160,
      kicker: 'KILTER 40°',
      range: { line: 'V5–V7', stacked: ['V5', 'V7'] },
      aspect: SQUARE_12X12,
      hasEmoji: true,
    });
    // No dash once it wraps: low over high.
    expect(card.lines).toEqual(['V5', 'V7']);
  });

  it('never sets a line wider than the cover leaves for it, so no V grade is cut', () => {
    for (const surface of Object.keys(SIZES) as GradeCoverSurface[]) {
      const spec = GRADE_COVER_SPECS[surface];
      const { width, height } = SIZES[surface];
      const layout = layoutGradeCover({
        width,
        height,
        spec,
        kicker: 'MOONBOARD 40°',
        range: { line: 'V10–V14', stacked: ['V10', 'V14'] },
        aspect: null,
        hasEmoji: false,
      });
      for (const line of layout.lines) {
        expect(heavyTextWidth(line, layout.fontSize, rangeLetterSpacing(layout.fontSize))).toBeLessThanOrEqual(
          width - spec.margin * 2,
        );
      }
    }
  });

  /** How far the worst lit hold pokes past the cover's edge, in points; ≤ 0 is in view. */
  function worstCut(layout: GradeCoverLayout, lights: readonly CoverLight[], width: number, height: number) {
    const plate = layout.plate;
    if (!plate) throw new Error('no plate');
    const cx = plate.left + plate.width / 2;
    const cy = plate.top + plate.height / 2;
    const radians = (-plate.angle * Math.PI) / 180;
    let worst = -Infinity;
    for (const light of lights) {
      const dx = (light.u - 0.5) * plate.width;
      const dy = (light.v - 0.5) * plate.height;
      const x = cx + dx * Math.cos(radians) - dy * Math.sin(radians);
      const y = cy + dx * Math.sin(radians) + dy * Math.cos(radians);
      const radius = light.r * plate.width;
      worst = Math.max(worst, radius - x, radius - y, x + radius - width, y + radius - height);
    }
    return worst;
  }

  // A square board's climb with holds out to its right edge: the first bleed cuts them off.
  const edgeLights: CoverLight[] = [
    { u: 0.95, v: 0.1, r: 0.02 },
    { u: 0.96, v: 0.5, r: 0.02 },
    { u: 0.9, v: 0.95, r: 0.02 },
    { u: 0.1, v: 0.95, r: 0.02 },
  ];

  it('keeps every lit hold in view where a placement allows it', () => {
    const { width, height } = SIZES.hero;
    const base = {
      width,
      height,
      spec: GRADE_COVER_SPECS.hero,
      kicker: 'TENSION 40°',
      range: { line: '7A–7C', stacked: ['7A', '7C'] as const },
      aspect: SQUARE_12X12,
      hasEmoji: false,
    };
    expect(worstCut(layoutGradeCover(base), edgeLights, width, height)).toBeGreaterThan(0);
    expect(worstCut(layoutGradeCover({ ...base, lights: edgeLights }), edgeLights, width, height)).toBeLessThanOrEqual(
      0,
    );
  });

  it('cuts less off the lit holds when no placement keeps them all in view', () => {
    for (const surface of ['card160', 'detail'] as const) {
      const { width, height } = SIZES[surface];
      const base = {
        width,
        height,
        spec: GRADE_COVER_SPECS[surface],
        kicker: 'TENSION 40°',
        range: { line: '7A–7C', stacked: ['7A', '7C'] as const },
        aspect: SQUARE_12X12,
        hasEmoji: false,
      };
      const plain = layoutGradeCover(base);
      const lit = layoutGradeCover({ ...base, lights: edgeLights });
      expect(lit.plate, surface).not.toBeNull();
      expect(lit.plate?.height ?? 0).toBeGreaterThanOrEqual(height * 0.66 - 0.01);
      expect(worstCut(lit, edgeLights, width, height), surface).toBeLessThan(
        worstCut(plain, edgeLights, width, height),
      );
    }
  });

  it('still places the plate when no placement keeps every lit hold in view', () => {
    const layout = layoutGradeCover({
      ...SIZES.card104,
      spec: GRADE_COVER_SPECS.card104,
      kicker: 'KILTER',
      range: { line: 'V3–V10', stacked: ['V3', 'V10'] },
      aspect: SQUARE_12X12,
      // A hold past the board's corner can never be in view.
      lights: [{ u: 1.4, v: 1.4, r: 0.02 }],
      hasEmoji: false,
    });
    expect(layout.plate).not.toBeNull();
  });

  it('draws no plate without a board', () => {
    const layout = layoutGradeCover({
      ...SIZES.card160,
      spec: GRADE_COVER_SPECS.card160,
      kicker: 'KILTER',
      range: { line: 'V3–V10', stacked: ['V3', 'V10'] },
      aspect: null,
      hasEmoji: false,
    });
    expect(layout.plate).toBeNull();
    // Alone, the largest size the cover takes.
    expect(layout.fontSize).toBe(GRADE_COVER_SPECS.card160.ladder[0]);
  });
});

describe('shareBelow', () => {
  it('measures the share of a quad past the bottom edge', () => {
    const square = corners({ x: 0, y: 0, w: 10, h: 10 });
    expect(shareBelow(square, 10)).toBe(0);
    expect(shareBelow(square, 5)).toBeCloseTo(0.5);
    expect(shareBelow(square, 0)).toBeCloseTo(1);
  });
});

describe('layoutGradeTile', () => {
  it('keeps a short range on one line at 18pt or more', () => {
    const tile = layoutGradeTile(gradeCoverRange('V4', 'V4'));
    expect(tile).toEqual({ kind: 'line', text: 'V4', fontSize: 22 });
  });

  it('puts a range too wide for 18pt in the corners, low top-left and high bottom-right', () => {
    const tile = layoutGradeTile(gradeCoverRange('V8', 'V11'));
    expect(tile).toEqual({ kind: 'corners', low: 'V8', high: 'V11', fontSize: GRADE_TILE_CORNER_SIZE });
    // Each corner grade fits the tile on its own.
    for (const grade of ['V8', 'V11', '7A+', 'V16']) {
      expect(heavyTextWidth(grade, GRADE_TILE_CORNER_SIZE, -0.5)).toBeLessThanOrEqual(GRADE_TILE_TEXT_WIDTH - 6);
    }
  });

  it('draws nothing without grades', () => {
    expect(layoutGradeTile(null)).toEqual({ kind: 'none' });
  });
});

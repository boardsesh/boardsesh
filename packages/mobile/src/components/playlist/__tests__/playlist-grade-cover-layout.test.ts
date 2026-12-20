import { BOARD_IMAGE_DIMENSIONS } from '@boardsesh/board-config';
import { describe, expect, it } from 'vitest';
import {
  GRADE_COVER_CARD_PLATE_SHARES,
  GRADE_COVER_HERO_PLATE_SHARES,
  GRADE_COVER_MARK_CLEARANCE,
  GRADE_COVER_SPECS,
  GRADE_TILE_CORNER_SIZE,
  GRADE_TILE_TEXT_WIDTH,
  KICKER_LETTER_SPACING,
  boxesOverlap,
  gradeCoverRange,
  growBox,
  heavyTextWidth,
  kickerLineHeight,
  layoutGradeCover,
  layoutGradeCoverWithMark,
  layoutGradeTile,
  plateBox,
  rangeLetterSpacing,
  rangeLineHeight,
  type Box,
  type CoverLight,
  type GradeCoverLayout,
  type GradeCoverSurface,
} from '../playlist-grade-cover-layout';
import { coverStampGeometry } from '../playlist-cover-stamp-layout';

/** Kilter Homewall 7x10 is about 0.78 wide per tall; the 12x12 boards are square. */
const HOMEWALL_7X10 = 0.78;
const SQUARE_12X12 = 1;
const SIZES: Record<GradeCoverSurface, { width: number; height: number }> = {
  card104: { width: 104, height: 104 },
  card160: { width: 160, height: 160 },
  detail: { width: 240, height: 240 },
  hero: { width: 370, height: 180 },
};

function textBoxes(surface: GradeCoverSurface, kicker: string, layout: GradeCoverLayout): Box[] {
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

const SQUARE_SURFACES: GradeCoverSurface[] = ['card104', 'card160', 'detail'];
const SMALLEST_CARD_SHARE = GRADE_COVER_CARD_PLATE_SHARES[GRADE_COVER_CARD_PLATE_SHARES.length - 1];
const SMALLEST_HERO_SHARE = GRADE_COVER_HERO_PLATE_SHARES[GRADE_COVER_HERO_PLATE_SHARES.length - 1];

/** The gap between two boxes that do not overlap, in points: the larger of the horizontal and vertical gaps. */
function gapBetween(first: Box, second: Box): number {
  const horizontal = Math.max(second.x - (first.x + first.w), first.x - (second.x + second.w));
  const vertical = Math.max(second.y - (first.y + first.h), first.y - (second.y + second.h));
  return Math.max(horizontal, vertical);
}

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

  it('stands every square cover’s plate straight on the bottom edge, clear of the type', () => {
    for (const surface of SQUARE_SURFACES) {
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
            const label = `${surface} ${aspect} ${range.line}`;
            const plate = layout.plate;
            expect(plate, label).not.toBeNull();
            if (!plate) {
              continue;
            }
            // No angle at all: the frame is a plain box.
            expect(Object.keys(plate).sort(), label).toEqual(['height', 'left', 'top', 'width']);
            // It reaches the bottom edge, so no ground shows under it.
            expect(plate.top + plate.height, label).toBeGreaterThanOrEqual(height);
            // At most 8% of its height runs off the bottom.
            expect(plate.top + plate.height - height, label).toBeLessThanOrEqual(plate.height * 0.08 + 0.01);
            expect(plate.top, label).toBeGreaterThanOrEqual(0);
            for (const box of textBoxes(surface, kicker, layout)) {
              expect(boxesOverlap(plateBox(plate), box), label).toBe(false);
            }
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
          if (!plate) {
            continue;
          }
          // It touches or crosses the bottom edge: no ground shows under it.
          expect(plate.top + plate.height, label).toBeGreaterThanOrEqual(height);
          // Its top stays inside the cover.
          expect(plate.top, label).toBeGreaterThanOrEqual(0);
          // Right-aligned: its right edge sits on the margin's line or past it.
          expect(plate.left + plate.width, label).toBeGreaterThanOrEqual(width - GRADE_COVER_SPECS.hero.margin);
          expect(plate.height, label).toBeGreaterThanOrEqual(height * SMALLEST_HERO_SHARE - 0.01);
          for (const box of textBoxes('hero', kicker, layout)) {
            expect(boxesOverlap(plateBox(plate), box), label).toBe(false);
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
    if (!plate) {
      throw new Error('no plate');
    }
    let worst = -Infinity;
    for (const light of lights) {
      const x = plate.left + light.u * plate.width;
      const y = plate.top + light.v * plate.height;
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
      expect(lit.plate?.height ?? 0).toBeGreaterThanOrEqual(height * SMALLEST_CARD_SHARE - 0.01);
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

describe('grade covers on every board shape', () => {
  /** Every board shape in the catalogue's art, landscape Tension Board 2 and the wide Kilter board included. */
  const ASPECTS = [
    ...new Set(
      Object.values(BOARD_IMAGE_DIMENSIONS).flatMap((images) =>
        Object.values(images).map(({ width, height }) => width / height),
      ),
    ),
  ];
  const TB2_LANDSCAPE = 1461 / 1144;
  const ranges = [
    gradeCoverRange('V4', 'V8'),
    gradeCoverRange('V3', 'V10'),
    gradeCoverRange('V10', 'V14'),
    gradeCoverRange('6C', '7A+'),
    gradeCoverRange('V4', 'V4'),
  ].flatMap((range) => (range ? [range] : []));
  const STAMPS = [null, { face: true, countText: '1.2k' }, { face: false, countText: '24' }];
  // The hero is the screen less its margins: 288pt on a 320pt phone up to 398pt on a 430pt one.
  const SURFACES: readonly { surface: 'card104' | 'card160' | 'hero'; width: number; height: number }[] = [
    { surface: 'card104', width: 104, height: 104 },
    { surface: 'card160', width: 160, height: 160 },
    { surface: 'hero', width: 288, height: 180 },
    { surface: 'hero', width: 343, height: 180 },
    { surface: 'hero', width: 398, height: 180 },
  ];

  it('never puts the plate on the type or the stamp, and never cuts a grade, landscape boards included', () => {
    expect(ASPECTS).toContain(TB2_LANDSCAPE);
    for (const { surface, width, height } of SURFACES) {
      const spec = GRADE_COVER_SPECS[surface];
      for (const aspect of ASPECTS) {
        for (const range of ranges) {
          for (const content of STAMPS) {
            const kicker = 'TENSION 40°';
            const mark = content ? (coverStampGeometry(surface, content, height)?.box ?? null) : null;
            const { layout, markKept } = layoutGradeCoverWithMark(
              { width, height, spec, kicker, range, aspect, hasEmoji: true },
              mark,
            );
            const label = `${surface} ${width} ${aspect.toFixed(3)} ${range.line} ${JSON.stringify(content)}`;
            const boxes = textBoxes(surface, kicker, layout);
            // The range fits inside the cover's margins at the size picked.
            expect(boxes[1].x + boxes[1].w, label).toBeLessThanOrEqual(width - spec.margin + 0.01);
            const plate = layout.plate;
            if (!plate) {
              continue;
            }
            for (const box of boxes) {
              expect(boxesOverlap(plateBox(plate), box), label).toBe(false);
            }
            if (mark && markKept) {
              expect(boxesOverlap(plateBox(plate), growBox(mark, GRADE_COVER_MARK_CLEARANCE)), label).toBe(false);
            }
            // Straight on the bottom edge, in its board's shape.
            expect(plate.top + plate.height, label).toBeGreaterThanOrEqual(height);
            expect(plate.width / plate.height, label).toBeCloseTo(aspect);
          }
        }
      }
    }
  });

  it('keeps a landscape Tension Board 2 climb on the 160 card and the hero', () => {
    for (const { surface, width, height } of SURFACES.filter((entry) => entry.surface !== 'card104')) {
      for (const range of ranges) {
        const layout = layoutGradeCover({
          width,
          height,
          spec: GRADE_COVER_SPECS[surface],
          kicker: 'TENSION 40°',
          range,
          aspect: TB2_LANDSCAPE,
          hasEmoji: true,
        });
        expect(layout.plate, `${surface} ${width} ${range.line}`).not.toBeNull();
      }
    }
  });
});

describe('layoutGradeCoverWithMark (the stamp)', () => {
  const ranges = [
    gradeCoverRange('V4', 'V8'),
    gradeCoverRange('V3', 'V10'),
    gradeCoverRange('V10', 'V14'),
    gradeCoverRange('6C', '7A+'),
  ].flatMap((range) => (range ? [range] : []));
  const STAMPS = [
    { face: true, countText: '24' },
    { face: true, countText: '1.2k' },
    { face: false, countText: '999k' },
    { face: true, countText: null },
  ];

  it(`keeps the plate at least ${GRADE_COVER_MARK_CLEARANCE}pt from a kept stamp, and the type off it`, () => {
    for (const surface of ['card104', 'card160', 'hero'] as const) {
      const { width, height } = SIZES[surface];
      for (const content of STAMPS) {
        const mark = coverStampGeometry(surface, content, height)?.box ?? null;
        for (const aspect of [HOMEWALL_7X10, SQUARE_12X12]) {
          for (const range of ranges) {
            const kicker = 'KILTER 40°';
            const { layout, markKept } = layoutGradeCoverWithMark(
              { width, height, spec: GRADE_COVER_SPECS[surface], kicker, range, aspect, hasEmoji: false },
              mark,
            );
            const label = `${surface} ${JSON.stringify(content)} ${aspect} ${range.line}`;
            if (!mark || !markKept) {
              continue;
            }
            if (layout.plate) {
              expect(boxesOverlap(plateBox(layout.plate), growBox(mark, GRADE_COVER_MARK_CLEARANCE)), label).toBe(
                false,
              );
              expect(gapBetween(plateBox(layout.plate), mark), label).toBeGreaterThanOrEqual(
                GRADE_COVER_MARK_CLEARANCE,
              );
            }
            for (const box of textBoxes(surface, kicker, layout)) {
              expect(boxesOverlap(box, mark), label).toBe(false);
            }
          }
        }
      }
    }
  });

  it('keeps the 104pt card’s range at 28pt or more with its plate when the face stays', () => {
    const { width, height } = SIZES.card104;
    const mark = coverStampGeometry('card104', { face: true, countText: null }, height)?.box ?? null;
    expect(mark).not.toBeNull();
    for (const aspect of [HOMEWALL_7X10, SQUARE_12X12]) {
      for (const range of ranges) {
        const input = {
          width,
          height,
          spec: GRADE_COVER_SPECS.card104,
          kicker: 'KILTER 40°',
          range,
          aspect,
          hasEmoji: false,
        };
        const { layout, markKept } = layoutGradeCoverWithMark(input, mark);
        const label = `${aspect} ${range.line}`;
        if (markKept) {
          expect(layout.plate, label).not.toBeNull();
          expect(layout.fontSize, label).toBeGreaterThanOrEqual(Math.min(28, layoutGradeCover(input).fontSize));
        } else {
          // A dropped face leaves the cover exactly as it is without one.
          expect(layout, label).toEqual(layoutGradeCover(input));
        }
      }
    }
    // The common case keeps it: a Homewall with a short range.
    const range = gradeCoverRange('V4', 'V8');
    if (!range) {
      throw new Error('no range');
    }
    expect(
      layoutGradeCoverWithMark(
        {
          width,
          height,
          spec: GRADE_COVER_SPECS.card104,
          kicker: 'KILTER 40°',
          range,
          aspect: HOMEWALL_7X10,
          hasEmoji: false,
        },
        mark,
      ).markKept,
    ).toBe(true);
  });

  it('keeps the stamp on the 160 card and the hero for a common Homewall range', () => {
    const range = gradeCoverRange('V4', 'V8');
    if (!range) {
      throw new Error('no range');
    }
    for (const surface of ['card160', 'hero'] as const) {
      const { width, height } = SIZES[surface];
      const mark = coverStampGeometry(surface, { face: true, countText: '1.2k' }, height)?.box ?? null;
      const { layout, markKept } = layoutGradeCoverWithMark(
        {
          width,
          height,
          spec: GRADE_COVER_SPECS[surface],
          kicker: 'KILTER 40°',
          range,
          aspect: HOMEWALL_7X10,
          hasEmoji: false,
        },
        mark,
      );
      expect(markKept, surface).toBe(true);
      expect(layout.plate, surface).not.toBeNull();
    }
  });

  it('lays the cover out as before without a stamp', () => {
    const range = gradeCoverRange('V3', 'V10');
    if (!range) {
      throw new Error('no range');
    }
    const input = {
      ...SIZES.card160,
      spec: GRADE_COVER_SPECS.card160,
      kicker: 'KILTER 40°',
      range,
      aspect: HOMEWALL_7X10,
      hasEmoji: false,
    };
    expect(layoutGradeCoverWithMark(input, null)).toEqual({ layout: layoutGradeCover(input), markKept: false });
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

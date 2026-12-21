import { describe, expect, it } from 'vitest';
import {
  bindLedPositionsToHoles,
  buildSprayLedMapping,
  carryResetLedLayout,
  createLedStripes,
  createWiring,
  DEFAULT_TNUT_CORNERS,
  generateLedPositions,
  generateTnutGrid,
  homographyFromAnchors,
  ledPairs,
  MAX_TNUT_LAYOUT_BYTES,
  moveLedStripeEndpoint,
  readTnutLayout,
  realignResetLedLayout,
  separateLedPair,
  setHoldLedLink,
  setTnutLedLink,
  sprayLedCalibrationKey,
  sprayLedLayoutForPhoto,
  SPRAY_LED_RESET_REVIEW_KEY,
  type Quad,
  type TnutLayout,
} from '../index';

const source = {
  frame: { width: 1000, height: 600 },
  homography: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  anchors: [
    [0, 0],
    [1000, 0],
    [1000, 600],
    [0, 600],
  ],
};
const target = {
  frame: { width: 2000, height: 1200 },
  homography: [2, 0, 0, 0, 2, 0, 0, 0, 1],
  anchors: source.anchors,
};
const key = (calibration: typeof source) => sprayLedCalibrationKey(calibration.frame, calibration.homography);

function fixture(): TnutLayout {
  const layout: TnutLayout = {
    version: 1,
    pattern: 'grid',
    rows: 3,
    columns: 3,
    firstRowOffset: false,
    corners: DEFAULT_TNUT_CORNERS,
    columnConvention: 'all',
    holes: [],
    ledPlacement: 'center',
    photoKey: key(source),
  };
  layout.holes = generateTnutGrid({ ...layout, pattern: 'grid' });
  layout.ledPositions = generateLedPositions(layout);
  layout.wiring = createWiring(layout.ledPositions, 'horizontal', 'tl', layout);
  return layout;
}

describe('LED setup across a spray wall reset', () => {
  it('keeps physical wiring and nut roles, but never copies obsolete hold IDs', () => {
    const original = fixture();
    const id = original.ledPositions![0].id;
    const linked = setHoldLedLink(setTnutLedLink(original, 4, [id]), 999, [id]);
    const result = carryResetLedLayout(linked, source, target, []);
    expect(result).toMatchObject({
      photoKey: key(target),
      holes: linked.holes,
      ledPositions: linked.ledPositions,
      wiring: linked.wiring,
      tnutLeds: linked.tnutLeds,
      holdLeds: [],
      holdAboveLeds: [],
    });
    expect(readTnutLayout(result)).not.toBeNull();
    expect(linked.holdLeds).toHaveLength(1);
    expect(linked.photoKey).toBe(key(source));
  });

  it('retains the physical layout for review if either photo has no calibration', () => {
    const original = fixture();
    for (const [from, to] of [
      [{ ...source, anchors: [] }, target],
      [source, { ...target, anchors: [] }],
    ]) {
      const result = readTnutLayout(carryResetLedLayout(original, from, to, []));
      expect(result?.photoKey).toBe(SPRAY_LED_RESET_REVIEW_KEY);
      expect(sprayLedLayoutForPhoto(result, key(target))).toMatchObject({
        photoKey: key(target),
        holes: original.holes,
        wiring: original.wiring,
      });
    }
  });

  it('does not rebind unrelated stale photo identities automatically', () => {
    const original = { ...fixture(), photoKey: 'stale' };
    expect(carryResetLedLayout(original, source, target, [])?.photoKey).toBe(SPRAY_LED_RESET_REVIEW_KEY);
    expect(sprayLedLayoutForPhoto(original, key(target))).toBeNull();
    expect(carryResetLedLayout(null, source, target, [])).toBeNull();
  });

  it('requires review when both quads are solvable but the new one reverses the wall', () => {
    const [tl, tr, br, bl] = source.anchors;
    const mirrored = {
      ...target,
      anchors: [tl, bl, br, tr],
      homography: [0, 2000 / 600, 0, 1.2, 0, 0, 0, 0, 1],
    };
    expect(carryResetLedLayout(fixture(), source, mirrored, [])?.photoKey).toBe(SPRAY_LED_RESET_REVIEW_KEY);
  });

  it('requires review when the stored transform does not rectify the marked corners', () => {
    const fallback = {
      ...source,
      frame: { width: 512, height: 256 },
      anchors: [
        [384, 256],
        [640, 256],
        [768, 512],
        [256, 512],
      ],
    };
    expect(carryResetLedLayout(fixture(), source, fallback, [])?.photoKey).toBe(SPRAY_LED_RESET_REVIEW_KEY);
    const saved = { ...fixture(), photoKey: key(fallback) };
    expect(carryResetLedLayout(saved, fallback, target, [])?.photoKey).toBe(SPRAY_LED_RESET_REVIEW_KEY);
  });

  it.each([0, 1, 2, 3])('checks the starting corner on a tilted photo (shift %i)', (shift) => {
    const upright: Quad = [
      [100, 100],
      [900, 90],
      [910, 690],
      [110, 700],
    ];
    const anchors = [...upright.slice(shift), ...upright.slice(0, shift)];
    const frame = { width: 810, height: 610 };
    const shifted = { frame, anchors, homography: homographyFromAnchors(anchors, frame) };
    const expected = shift === 0 ? key(shifted) : SPRAY_LED_RESET_REVIEW_KEY;
    expect(carryResetLedLayout(fixture(), source, shifted, [])?.photoKey).toBe(expected);
  });
});

describe('realigning an installed LED layout after reset', () => {
  const corners = {
    topLeft: { x: 0.18, y: 0.12 },
    topRight: { x: 0.8, y: 0.2 },
    bottomLeft: { x: 0.15, y: 0.82 },
    bottomRight: { x: 0.9, y: 0.85 },
  };

  it('matches the grid preview in both directions when the vanishing point is on the photo edge', () => {
    const trapezoid = {
      topLeft: { x: 0.4, y: 0.2 },
      topRight: { x: 0.6, y: 0.2 },
      bottomLeft: { x: 0.1, y: 0.8 },
      bottomRight: { x: 0.9, y: 0.8 },
    };
    const original = fixture();
    const aligned = realignResetLedLayout(original, trapezoid)!;
    const preview = generateTnutGrid({ ...original, pattern: 'grid', corners: trapezoid });
    const restored = realignResetLedLayout(aligned, original.corners)!;
    for (const [index, hole] of preview.entries()) {
      expect(aligned.holes[index].x).toBeCloseTo(hole.x, 8);
      expect(aligned.holes[index].y).toBeCloseTo(hole.y, 8);
      expect(restored.holes[index].x).toBeCloseTo(original.holes[index].x, 8);
      expect(restored.holes[index].y).toBeCloseTo(original.holes[index].y, 8);
    }
    expect(restored.wiring).toEqual(original.wiring);
  });

  it.each(['below', 'alternating'] as const)('keeps the same lower and upper indices for %s', (placement) => {
    const pattern = placement === 'alternating' ? 'offset' : 'grid';
    const grid: TnutLayout = { ...fixture(), pattern, ledPlacement: placement, rows: 5, columns: 5 };
    grid.holes = generateTnutGrid({ ...grid, pattern });
    grid.ledPositions = generateLedPositions(grid);
    grid.wiring = createWiring(grid.ledPositions, 'horizontal', 'tl', grid);
    const before = buildSprayLedMapping(grid, source.frame, []).holes;
    expect(before.some((hole) => hole.indices.length && hole.aboveIndices.length)).toBe(true);
    const aligned = realignResetLedLayout(grid, corners)!;
    expect(buildSprayLedMapping(aligned, target.frame, []).holes).toEqual(before);
  });

  it.each([
    { x: 0.35, y: 0.87 },
    { x: 0.65, y: 0.9 },
  ])('keeps upper assignments when a single column tilts to $x', (bottomLeft) => {
    const grid = { ...fixture(), pattern: 'grid' as const, columns: 1, ledPlacement: 'below' as const };
    grid.holes = generateTnutGrid(grid);
    grid.ledPositions = generateLedPositions(grid);
    grid.ledPositions = bindLedPositionsToHoles(grid, source.frame);
    grid.wiring = createWiring(grid.ledPositions, 'horizontal', 'tl', grid);
    const before = buildSprayLedMapping(grid, source.frame, []).holes;
    expect(before[1].aboveIndices).toEqual([0]);
    const aligned = realignResetLedLayout(grid, { ...grid.corners, bottomLeft })!;
    expect(buildSprayLedMapping(aligned, target.frame, []).holes).toEqual(before);
  });

  it('keeps a fully linked 50 by 50 paired installation within the save limit', () => {
    const grid: TnutLayout = { ...fixture(), rows: 50, columns: 50, ledPlacement: 'sides' };
    grid.holes = generateTnutGrid({ ...grid, pattern: 'grid' });
    const leds = generateLedPositions(grid);
    grid.ledPositions = leds;
    grid.wiring = createWiring(leds, 'horizontal', 'tl', grid);
    grid.tnutLeds = grid.holes.map((hole, index) => ({
      hole,
      ledIds: [leds[2 * index].id, leds[2 * index + 1].id],
    }));
    const edited = separateLedPair(grid, leds[0].id);
    expect(Buffer.byteLength(JSON.stringify(edited))).toBeLessThanOrEqual(MAX_TNUT_LAYOUT_BYTES);
    const aligned = realignResetLedLayout(edited, corners)!;
    expect(aligned.ledGroups).toEqual(edited.ledGroups);
    expect(aligned.ledPositions).toHaveLength(5000);
    expect(aligned.tnutLeds).toHaveLength(2500);
    expect(Buffer.byteLength(JSON.stringify(aligned))).toBeLessThanOrEqual(MAX_TNUT_LAYOUT_BYTES);
  });

  it('refuses to merge two extra mounting holes at the photo boundary', () => {
    const grid = fixture();
    grid.holes.push({ x: 0.01, y: 0.5 }, { x: 0.02, y: 0.5 });
    expect(
      realignResetLedLayout(grid, {
        ...DEFAULT_TNUT_CORNERS,
        topLeft: { x: 0, y: 0.1 },
        bottomLeft: { x: 0, y: 0.9 },
      }),
    ).toBeNull();
  });

  it('projects hand edits and both T-nut roles with the grid and keeps pairs and indices', () => {
    const layout = { ...fixture(), ledPlacement: 'sides' as const };
    layout.holes.pop();
    layout.holes.push({ x: 0.3, y: 0.3 });
    const leds = generateLedPositions(layout);
    layout.ledPositions = leds;
    layout.wiring = createWiring(leds, 'horizontal', 'tl', layout);
    const linked = setTnutLedLink(layout, 4, [leds[0].id]);
    linked.tnutLeds![0].aboveLedIds = [leds[1].id];
    const [first] = leds;
    const moved = { ...first, x: first.x + 0.05 };
    linked.ledPositions = [moved, ...leds.slice(1)];
    const result = realignResetLedLayout(linked, corners)!;
    const expected = generateTnutGrid({ ...layout, pattern: 'grid', corners });
    expect(result.holes[4].x).toBeCloseTo(expected[4].x, 8);
    expect(result.holes[4].y).toBeCloseTo(expected[4].y, 8);
    expect(result.holes[8].x).toBeLessThan(result.holes[4].x);
    expect(result.ledPositions![0].x).toBeGreaterThan(result.ledPositions![0].origin!.x);
    expect(result.ledPositions![0].hole).toEqual(result.holes[0]);
    expect(result.tnutLeds).toEqual([{ ...linked.tnutLeds![0], hole: result.holes[4] }]);
    expect(ledPairs(result)).toEqual(ledPairs(linked));
    expect(result.wiring).toEqual(linked.wiring);
    expect(linked.ledPositions[0]).toEqual(moved);
  });

  it.each(['vertical', 'horizontal'] as const)('keeps edited %s strips intact', (orientation) => {
    const layout = createLedStripes(fixture(), orientation, 8);
    if (layout === 'capacity') {
      throw new Error('Expected three strips');
    }
    const first = layout.ledStripes!.stripes[0];
    const edited = moveLedStripeEndpoint(layout, first.id, 'start', { x: 0.25, y: 0.25 });
    edited.wiring = createWiring(edited.ledPositions!, orientation, 'tl', edited);
    const result = realignResetLedLayout(edited, corners)!;
    const stripe = result.ledStripes!.stripes[0];
    expect(stripe.start).not.toEqual({ x: 0.25, y: 0.25 });
    expect(result.ledPositions![0]).toMatchObject(stripe.start);
    expect(stripe.ledIds).toEqual(first.ledIds);
    expect(result.wiring).toEqual(edited.wiring);
    expect(readTnutLayout(result)).toEqual(result);
  });

  it('translates a strip endpoint at the vanishing point without projecting it to infinity', () => {
    const grid = {
      ...fixture(),
      pattern: 'grid' as const,
      corners: {
        topLeft: { x: 0.375, y: 0.25 },
        topRight: { x: 0.625, y: 0.25 },
        bottomLeft: { x: 0.25, y: 0.5 },
        bottomRight: { x: 0.75, y: 0.5 },
      },
    };
    grid.holes = generateTnutGrid(grid);
    const striped = createLedStripes(grid, 'vertical', 15);
    if (striped === 'capacity') {
      throw new Error('Expected three strips');
    }
    const aligned = realignResetLedLayout(striped, {
      topLeft: { x: 0.475, y: 0.25 },
      topRight: { x: 0.725, y: 0.25 },
      bottomLeft: { x: 0.35, y: 0.5 },
      bottomRight: { x: 0.85, y: 0.5 },
    });
    expect(aligned?.ledStripes?.stripes[0].start).toEqual({ x: 0.6, y: 0 });
  });

  it.each([
    [1, 3],
    [3, 1],
    [1, 1],
  ])('ignores hidden corners in a %i by %i grid', (rows, columns) => {
    const grid = { ...fixture(), pattern: 'grid' as const, rows, columns };
    grid.holes = generateTnutGrid(grid);
    grid.ledPositions = generateLedPositions(grid);
    grid.wiring = createWiring(grid.ledPositions, 'horizontal', 'tl', grid);
    const aligned = realignResetLedLayout(grid, corners)!;
    const expected = generateTnutGrid({ ...grid, corners });
    for (const [index, hole] of expected.entries()) {
      expect(aligned.ledPositions![index].x).toBeCloseTo(hole.x, 8);
      expect(aligned.ledPositions![index].y).toBeCloseTo(hole.y, 8);
    }
    expect(aligned.wiring).toEqual(grid.wiring);
  });
});

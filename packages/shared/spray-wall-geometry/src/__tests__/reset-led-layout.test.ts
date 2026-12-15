import { describe, expect, it } from 'vitest';
import {
  carryResetLedLayout,
  createWiring,
  DEFAULT_TNUT_CORNERS,
  generateLedPositions,
  generateTnutGrid,
  readTnutLayout,
  setHoldLedLink,
  setTnutLedLink,
  sprayLedCalibrationKey,
  sprayLedLayoutForPhoto,
  SPRAY_LED_RESET_REVIEW_KEY,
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
});

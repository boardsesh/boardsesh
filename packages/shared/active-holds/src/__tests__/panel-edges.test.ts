import { invert, mapPoint, squareToQuad, type Quad } from '@boardsesh/spray-wall-geometry';
import { describe, expect, it } from 'vitest';
import type { PixelImage } from '../features';
import type { HoldMap } from '../hold-map';
import { findPanelEdges } from '../panel-edges';

const map: HoldMap = {
  boardWidth: 280,
  boardHeight: 320,
  holdTargets: Array.from({ length: 14 * 16 }, (_, id) => ({
    id,
    cx: (id % 14) * 20 + 10,
    cy: Math.floor(id / 14) * 20 + 10,
  })),
};
const front: Quad = [
  [52, 80],
  [332, 80],
  [332, 400],
  [52, 400],
];
const angled: Quad = [
  [26, 62],
  [350, 95],
  [275, 372],
  [73, 397],
];

/** A wall with unlit discs. Some have less contrast than others. */
function film(corners: Quad, holds = map.holdTargets): PixelImage {
  const width = 480;
  const height = 540;
  const data = new Uint8ClampedArray(width * height * 4);
  const project = squareToQuad(corners);
  const unproject = invert(project);
  function pixel(x: number, y: number, luminance: number) {
    const at = 4 * (y * width + x);
    data[at] = data[at + 1] = data[at + 2] = luminance;
    data[at + 3] = 255;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [u, v] = mapPoint(unproject, x, y);
      const onWall = u >= 0 && u < 1 && v >= 0 && v < 1;
      pixel(x, y, onWall ? 155 : 55);
    }
  }
  for (const { id, cx, cy } of holds) {
    const [col, row] = mapPoint(project, cx / map.boardWidth, cy / map.boardHeight);
    for (let y = -4; y <= 4; y++) {
      for (let x = -4; x <= 4; x++) {
        if (x * x + y * y <= 16) {
          pixel(Math.round(col) + x, Math.round(row) + y, id % 3 === 0 ? 204 : 37);
        }
      }
    }
  }
  return { width, height, data };
}

describe('panel boundary suggestions', () => {
  it.each([{ corners: front }, { corners: angled }])('places the panel over an off-centre board', ({ corners }) => {
    const found = findPanelEdges(film(corners), map);
    expect(found).not.toBeNull();
    expect(found!.score).toBeGreaterThan(0);
    expect(found!.score).toBeLessThanOrEqual(1);
    found!.quad.forEach(([x, y], index) => {
      const [expectedX, expectedY] = corners[index];
      expect(Math.hypot(x - expectedX, y - expectedY)).toBeLessThan(4);
    });
  });

  it('can estimate a board with the lower right quarter obscured', () => {
    const remaining = map.holdTargets.filter(({ cx, cy }) => cx < 140 || cy < 160);
    expect(findPanelEdges(film(angled, remaining), map)).not.toBeNull();
  });

  it('rejects a blank frame and a rectangle with no holds', () => {
    const image = film(front, []);
    expect(findPanelEdges(image, map)).toBeNull();
    image.data.fill(0);
    expect(findPanelEdges(image, map)).toBeNull();
  });

  it('requires visible agreement across the wall', () => {
    const cornerOnly = map.holdTargets.filter(({ cx, cy }) => cx < 140 && cy < 160);
    expect(findPanelEdges(film(angled, cornerOnly), map)).toBeNull();
    expect(findPanelEdges(film(front), { ...map, holdTargets: cornerOnly })).toBeNull();
  });

  it('rejects a few matching rows even when they span all four quarters', () => {
    const sparse = map.holdTargets.filter(({ cy }) => cy % 60 === 30);
    expect(findPanelEdges(film(front, sparse), map)).toBeNull();
  });

  it('rejects a wall with the right edges but a different pattern', () => {
    const shifted = map.holdTargets.map(({ id, cx, cy }) => ({ id, cx: cx + 8, cy: cy - 8 }));
    expect(findPanelEdges(film(front, shifted), map)).toBeNull();
  });
});

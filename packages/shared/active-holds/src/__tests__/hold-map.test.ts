import { describe, expect, it } from 'vitest';
import {
  automaticHolds,
  boardLighting,
  detectMapped,
  projectHolds,
  referenceHolds,
  type HoldMap,
  type Point,
} from '../index';

const map: HoldMap = {
  boardWidth: 220,
  boardHeight: 220,
  holdTargets: [
    { id: 0, cx: 20, cy: 20 },
    { id: 4421, cx: 200, cy: 20 },
    { id: 112, cx: 200, cy: 200 },
    { id: 5002, cx: 20, cy: 200 },
    { id: 500, cx: 95, cy: 101 },
  ],
};
const corners: Point[] = [
  [20, 20],
  [200, 20],
  [200, 200],
  [20, 200],
];
const refs = [0, 4421, 112, 5002];

describe('projecting a hold map into a video', () => {
  it('keeps actual sparse placement IDs, including Woods zero, through perspective', () => {
    expect(referenceHolds(map)).toEqual(refs);
    const taps: Point[] = [
      [10, 20],
      [205, 15],
      [169, 201],
      [54, 189],
    ];
    const cells = projectHolds(220, 220, taps, map);
    expect(cells.map((c) => c.holdId)).toEqual([...refs, 500]);
    for (const [index, [x, y]] of taps.entries()) {
      expect(cells[index]).toMatchObject({ x: expect.closeTo(x), y: expect.closeTo(y) });
    }
    expect(cells.at(-1)?.x).toBeLessThan(110);
  });

  it('retains visible holds across the intermediate vanishing line of custom corners', () => {
    const anchors: Point[] = [
      [90, 100],
      [110, 100],
      [160, 200],
      [40, 200],
    ];
    const points: Point[] = [...anchors, [100, 40], [100, 80]];
    const wall = { boardWidth: 300, boardHeight: 300, holdTargets: points.map(([cx, cy], id) => ({ cx, cy, id })) };
    const projected = projectHolds(300, 300, anchors, wall, [0, 1, 2, 3]);
    expect(projected).toHaveLength(6);
    for (const { x, y, holdId } of projected) {
      expect(x).toBeCloseTo(points[holdId][0]);
      expect(y).toBeCloseTo(points[holdId][1]);
    }
  });

  it('requires custom picks for a wall whose nearest corners repeat', () => {
    const points = [
      [10, 50],
      [55, 40],
      [70, 60],
      [80, 38],
      [95, 60],
    ];
    const wall = { boardWidth: 100, boardHeight: 100, holdTargets: points.map(([cx, cy], id) => ({ cx, cy, id })) };
    expect(referenceHolds(wall)).toEqual([]);
    expect(projectHolds(220, 220, corners, wall, [0, 1, 3, 4]).length).toBeGreaterThanOrEqual(4);
    expect(referenceHolds({ ...map, holdTargets: map.holdTargets.slice(0, 3) })).toEqual([]);
  });

  it('rejects unknown, crossed and duplicate reference holds', () => {
    for (const ids of [
      [0, 4421, 112, 404],
      [0, 112, 4421, 5002],
      [0, 0, 112, 5002],
    ]) {
      expect(() => projectHolds(220, 220, corners, map, ids)).toThrow();
    }
    expect(() =>
      projectHolds(220, 220, corners, { ...map, holdTargets: [...map.holdTargets, map.holdTargets[0]] }),
    ).toThrow();
    expect(() => projectHolds(220, 220, [...corners.slice(0, 3), [-1, 192]], map)).toThrow();
  });
});

describe('mapped video frames', () => {
  function image() {
    const data = new Uint8ClampedArray(220 * 220 * 4);
    for (let i = 0; i < data.length; i += 4) {
      data.set([90, 90, 90, 255], i);
    }
    return { width: 220, height: 220, data };
  }
  it.each(['point', 'glow'] as const)('finds three %s lights and abstains on an unlit wall', (lighting) => {
    const frame = image();
    const scan = () => automaticHolds(detectMapped(frame, corners, map, refs, lighting));
    expect(scan().size).toBe(0);
    for (const { cx, cy } of map.holdTargets.slice(0, 3)) {
      if (lighting === 'point') {
        frame.data.set([255, 255, 255, 255], 4 * (cy * 220 + cx));
      } else {
        for (let dy = -15; dy <= 15; dy++) {
          for (let dx = -15; dx <= 15; dx++) {
            if (Math.abs(Math.hypot(dx, dy) - 13) < 1.5) {
              frame.data.set([16, 245, 255, 255], 4 * ((cy + dy) * 220 + cx + dx));
            }
          }
        }
      }
    }
    expect([...scan()]).toEqual(refs.slice(0, 3));
  });
  it('validates RGBA bounds before scoring', () => {
    expect(() => detectMapped({ ...image(), width: 120 }, corners, map, refs, 'point')).toThrow(/RGBA/);
  });

  it('distinguishes a lit So iLL face from a bright rim or coloured background', () => {
    const frame = image();
    const scan = (board: string) => detectMapped(frame, corners, map, refs, boardLighting(board)).at(-1)!.score;
    const paint = (inner: number, outer: number) => {
      for (let y = 0; y < frame.height; y++) {
        for (let x = 0; x < frame.width; x++) {
          const distance = Math.hypot(x - 95, y - 101);
          if (distance >= inner && distance <= outer) {
            frame.data.set([20, 245, 255, 255], 4 * (y * frame.width + x));
          }
        }
      }
    };
    expect(boardLighting('tension')).toBe('point');
    paint(32, 38);
    expect(scan('kilter')).toBeGreaterThan(0.7);
    expect(scan('soill')).toBe(0);
    paint(0, 32);
    expect(scan('soill')).toBeGreaterThan(0.7);
    paint(38, 100);
    expect(scan('soill')).toBe(0);
  });
});

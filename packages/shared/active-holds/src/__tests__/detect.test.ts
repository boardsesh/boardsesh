import { describe, expect, it } from 'vitest';
import { automaticHolds, detect, projectGrid, scanSize, type Point } from '../index';

const corners: Point[] = [
  [20, 20],
  [420, 20],
  [420, 700],
  [20, 700],
];

describe('MoonBoard calibration', () => {
  it('maps A1 up to K18 in placement order', () => {
    const cells = projectGrid(440, 720, corners, 18, 18, 1);
    expect(cells).toHaveLength(198);
    expect(cells[0]).toMatchObject({ name: 'A1', holdId: 1, x: 20, y: expect.closeTo(700) });
    expect(cells[197]).toMatchObject({ name: 'K18', holdId: 198, x: expect.closeTo(420), y: 20 });
    expect(cells[49]).toMatchObject({ name: 'F5', holdId: 50, x: expect.closeTo(220), y: expect.closeTo(540) });
  });

  it('keeps row numbers on a Mini even if the photo crops out row one', () => {
    const cells = projectGrid(
      440,
      440,
      [
        [20, 20],
        [420, 20],
        [420, 420],
        [20, 420],
      ],
      12,
      12,
      2,
    );
    expect(cells).toHaveLength(121);
    expect(cells[0].name).toBe('A2');
    expect(cells.at(-1)?.name).toBe('K12');
  });

  it('supports a horizon through the photo origin and holes on the very edge', () => {
    const perspective = projectGrid(
      800,
      960,
      [
        [200, 300],
        [400, 300],
        [500, 600],
        [100, 600],
      ],
      18,
      18,
      1,
    );
    expect(perspective).toHaveLength(198);
    expect(perspective[0].x).toBeCloseTo(100);
    expect(
      projectGrid(
        800,
        960,
        [
          [0, 20],
          [360, 0],
          [350, 875],
          [7, 816],
        ],
        18,
        18,
        1,
      ),
    ).toHaveLength(198);
  });

  it('rejects missing, crossed and reversed corners and impossible row ranges', () => {
    const [a, b, c, d] = corners;
    for (const quad of [
      [a, b, c],
      [a, b, b, d],
      [a, d, c, b],
      [a, c, b, d],
    ]) {
      expect(() => projectGrid(440, 720, quad, 18, 18, 1)).toThrow('clockwise');
    }
    expect(() => projectGrid(440, 720, corners, 12, 18, 1)).toThrow('rows');
    expect(() => projectGrid(440, 720, corners, 18, 5, 5)).toThrow('rows');
  });

  it('scales original anchor coordinates with a large photo', () => {
    const { width, height, toScanPoint } = scanSize(3000, 4000);
    expect([width, height]).toEqual([1536, 2048]);
    expect(toScanPoint([1500, 2000])).toEqual([768, 1024]);
  });
});

function picture() {
  const width = 440;
  const height = 720;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < data.length; index += 4) {
    data.set([100, 100, 100, 255], index);
  }
  const point = (x: number, y: number, rgb: number[]) => data.set([...rgb, 255], 4 * (y * width + x));
  const scan = () => detect({ width, height, data }, corners, 18, 18, 1);
  return { point, scan };
}

describe('lit positions', () => {
  it('abstains on a blank board and on isolated reflections', () => {
    const { point, scan } = picture();
    expect(automaticHolds(scan()).size).toBe(0);
    point(20, 20, [255, 255, 255]);
    const cells = scan();
    expect(cells.filter((cell) => cell.score > 0.7)).toHaveLength(1);
    expect(automaticHolds(cells).size).toBe(0);
    expect(automaticHolds(Array(3).fill(cells[187])).size).toBe(0);
  });

  it('reads single-colour peaks and returns ids independent of the catalogue', () => {
    const { point, scan } = picture();
    point(20, 20, [255, 0, 0]);
    point(220, 340, [0, 0, 255]);
    point(420, 700, [0, 255, 0]);
    point(80, 80, [255, 255, 255]); // outside all candidate windows
    const cells = scan();
    expect(cells.every((cell) => Number.isFinite(cell.score))).toBe(true);
    expect([...automaticHolds(cells)]).toEqual([11, 105, 188]);
  });

  it('fails closed on incomplete decoded pixels', () => {
    expect(() => detect({ width: 440, height: 720, data: new Uint8ClampedArray(4) }, corners, 18, 18, 1)).toThrow(
      'RGBA',
    );
  });
});

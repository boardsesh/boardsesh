// The four anchors are LED holes. The plywood corners and the bolts are offset.
import {
  homographyFromAnchors,
  invert,
  isSolvableAnchorQuad,
  mapPoint,
  quadDoubleArea,
} from '@boardsesh/spray-wall-geometry';

export type Point = [number, number];
export type Cell = { holdId: number; name: string; x: number; y: number; spacing: number };

export function holdName(holdId: number) {
  return String.fromCharCode(65 + ((holdId - 1) % 11)) + Math.ceil(holdId / 11);
}

// Both training and inference start from the upright, full-size photo.
export function scanSize(photoWidth: number, photoHeight: number) {
  const scale = Math.min(1, 2048 / Math.max(photoWidth, photoHeight));
  const width = Math.round(photoWidth * scale);
  const height = Math.round(photoHeight * scale);
  if (Math.min(width, height) < 64) {
    throw new Error('Use a larger photo.');
  }
  const toScanPoint = ([x, y]: Point): Point => [(x * width) / photoWidth, (y * height) / photoHeight];
  return { width, height, toScanPoint };
}

export function projectGrid(
  width: number,
  height: number,
  anchors: Point[],
  rows: 12 | 18,
  top: number,
  bottom: number,
): Cell[] {
  if (
    ![12, 18].includes(rows) ||
    !Number.isInteger(top) ||
    !Number.isInteger(bottom) ||
    top > rows ||
    bottom < 1 ||
    bottom >= top
  ) {
    throw new Error('Choose two different rows, with the higher number first.');
  }
  if (
    !isSolvableAnchorQuad(anchors) ||
    quadDoubleArea(anchors) <= 0 ||
    anchors.some(([x, y]) => x < 0 || x >= width || y < 0 || y >= height)
  ) {
    throw new Error('Mark the four LED holes clockwise from the top left.');
  }
  // Place the solver's origin on the board. The photo's top-left corner
  // can lie on the vanishing line, where its fixed h22 = 1 is unsolvable.
  const [originX, originY] = anchors[0];
  const relative = anchors.map(([x, y]) => [x - originX, y - originY]);
  const projection = invert(homographyFromAnchors(relative, { width: 10, height: top - bottom }));
  const cells: Cell[] = [];
  for (let row = 1; row <= rows; row++) {
    for (let col = 0; col < 11; col++) {
      const depth = top - row;
      // A cropped board may project through infinity beyond its calibrated rows.
      if (projection[6] * col + projection[7] * depth + projection[8] <= 0) {
        continue;
      }
      const [relativeX, relativeY] = mapPoint(projection, col, depth);
      if (relativeX + originX < -1e-7 || relativeY + originY < -1e-7) {
        continue;
      }
      const x = Math.max(0, relativeX + originX);
      const y = Math.max(0, relativeY + originY);
      if (!(x < width && y < height)) {
        continue;
      }
      const gaps = [
        mapPoint(projection, col - 1, depth),
        mapPoint(projection, col + 1, depth),
        mapPoint(projection, col, depth - 1),
        mapPoint(projection, col, depth + 1),
      ];
      const spacing = Math.min(...gaps.map(([nearX, nearY]) => Math.hypot(nearX - relativeX, nearY - relativeY)));
      if (!Number.isFinite(spacing) || spacing < 5) {
        continue;
      }
      // MoonBoard's placement numbers always start at A1 and run to the right,
      // including the empty first row on the 2020 Mini.
      const holdId = (row - 1) * 11 + col + 1;
      cells.push({ holdId, name: holdName(holdId), x, y, spacing });
    }
  }
  if (!cells.length) {
    throw new Error('Use a closer photo so the individual LEDs are visible.');
  }
  return cells;
}

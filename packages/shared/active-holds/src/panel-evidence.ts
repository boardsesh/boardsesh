import { mapPoint, squareToQuad, type Quad } from '@boardsesh/spray-wall-geometry';
import type { PixelImage } from './features';
import type { HoldMap } from './hold-map';

type Location = { x: number; y: number };

/** Give each part of the wall an equal vote even on a densely set spray wall. */
export function sampleLocations({ boardWidth, boardHeight, holdTargets }: HoldMap): Location[] {
  const locations = new Map<number, Location>();
  for (const { cx, cy } of holdTargets) {
    const x = cx / boardWidth;
    const y = cy / boardHeight;
    if (x >= 0.03 && x <= 0.97 && y >= 0.03 && y <= 0.97) {
      const tile = Math.floor(x * 10) + 10 * Math.floor(y * 10);
      if (!locations.has(tile)) {
        locations.set(tile, { x, y });
      }
    }
  }
  return [...locations.values()];
}

// A hold can be darker or lighter than the panel. Cap the response so a single
// bright reflection doesn't outweigh lots of smaller differences.
function contrast({ data, width }: PixelImage, at: number, radius: number) {
  const side = radius * 4;
  const down = side * width;
  let change = 0;
  for (let i = at; i < at + 3; i++) {
    const around = (data[i - side] + data[i + side] + data[i - down] + data[i + down]) / 4;
    change += Math.abs(data[i] - around);
  }
  return Math.min(75, change / 3);
}

/** Compare the projected hold centres with neighbouring patches. A blank
 * wall, poster or busy texture can have four excellent straight edges. */
export function holdEvidence(image: PixelImage, map: HoldMap, locations: Location[], quad: Quad) {
  const transform = squareToQuad(quad);
  const { width, height } = image;
  const area = Math.abs(
    transform[0] * (transform[4] - transform[5] * transform[7]) -
      transform[1] * (transform[3] - transform[5] * transform[6]) +
      transform[2] * (transform[3] * transform[7] - transform[4] * transform[6]),
  );
  const quadrants = [0, 0, 0, 0];
  let strength = 0;
  let hits = 0;
  for (const { x, y } of locations) {
    const [cx, cy] = mapPoint(transform, x, y);
    const col = Math.round(cx);
    const row = Math.round(cy);
    // Local area falls as the cube of the perspective denominator.
    const depth = transform[6] * x + transform[7] * y + 1;
    const pitch = Math.sqrt(area / (map.holdTargets.length * depth ** 3));
    const radius = Math.round(0.42 * pitch);
    if (radius < 2 || Math.min(col, row, width - 1 - col, height - 1 - row) < 2 * radius) {
      continue;
    }
    const at = 4 * (row * width + col);
    const middle = contrast(image, at, radius);
    const side = 4 * radius;
    const down = side * width;
    const nearby =
      (contrast(image, at - side, radius) +
        contrast(image, at + side, radius) +
        contrast(image, at - down, radius) +
        contrast(image, at + down, radius)) /
      4;
    const extra = middle - nearby;
    strength += extra;
    if (extra >= 12) {
      quadrants[Number(x >= 0.5) + 2 * Number(y >= 0.5)]++;
      hits++;
    }
  }
  if (
    // Repeated rows of holds can vote for an interior rectangle. Demand a
    // clear contrast gain at the mapped positions in most of the panel.
    hits < Math.max(8, locations.length * 0.4) ||
    quadrants.filter((count) => count >= 2).length < 3 ||
    strength < locations.length * 8
  ) {
    return 0;
  }
  return (hits + strength / 75) / (2 * locations.length);
}

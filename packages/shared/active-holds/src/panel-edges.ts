import { isSolvableAnchorQuad, quadDoubleArea, type Quad } from '@boardsesh/spray-wall-geometry';
import type { PixelImage } from './features';
import type { HoldMap } from './hold-map';
import { holdEvidence, sampleLocations } from './panel-evidence';

// Only the line search needs a thumbnail. Check small holds on the original frame.
const LONG_SIDE = 224;
const MIN_STEP = 18;
const MAX_LINES = 6;
const SLOPE_STEPS = 64;
const MAX_SLOPE = 36;
const SAMPLE_OFFSETS = [0.25, 0.75];

type Line = { slope: number; start: number; sign: number };
type Axis = { across: number; along: number; step: number; stride: number; gray: Uint8Array };

function thumbnail(image: PixelImage) {
  const { width, height, data } = image;
  const ratio = Math.max(1, width / LONG_SIDE, height / LONG_SIDE);
  const cols = Math.round(width / ratio);
  const rows = Math.round(height / ratio);
  const gray = new Uint8Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      let total = 0;
      for (const dy of SAMPLE_OFFSETS) {
        const row = Math.floor(((y + dy) * height) / rows);
        for (const dx of SAMPLE_OFFSETS) {
          const at = (row * width + Math.floor(((x + dx) * width) / cols)) * 4;
          total += (data[at] + data[at + 1] * 2 + data[at + 2]) * data[at + 3];
        }
      }
      gray[y * cols + x] = total / (16 * 255);
    }
  }
  return { cols, rows, gray };
}

/** Signed Hough votes. A panel edge is light-to-dark (or the reverse) along
 * most of its length, whereas scattered holds produce edges of both signs. */
function panelLines({ gray, across, along, step, stride }: Axis): Line[] {
  const centre = (along - 1) / 2;
  const votes = new Int16Array(across * (2 * MAX_SLOPE + 1));
  // Moving one column moves the vote by exactly one bin for every angle.
  const shifts = new Int16Array(2 * MAX_SLOPE + 1);
  for (let row = 0; row < along; row++) {
    for (let angle = -MAX_SLOPE; angle <= MAX_SLOPE; angle++) {
      shifts[angle + MAX_SLOPE] = Math.round(((centre - row) * angle) / SLOPE_STEPS);
    }
    for (let col = 0; col < across - 1; col++) {
      const at = row * stride + col * step;
      const jump = gray[at + step] - gray[at];
      if (Math.abs(jump) < MIN_STEP) {
        continue;
      }
      const sign = jump > 0 ? 1 : -1;
      for (let bin = 0; bin < shifts.length; bin++) {
        const offset = col + shifts[bin];
        if (offset >= 0 && offset < across) {
          votes[bin * across + offset] += sign;
        }
      }
    }
  }

  const lines: Line[] = [];
  while (lines.length < MAX_LINES) {
    let best = -1;
    let strength = Math.max(10, along * 0.1);
    for (let i = 0; i < votes.length; i++) {
      if (Math.abs(votes[i]) > strength) {
        strength = Math.abs(votes[i]);
        best = i;
      }
    }
    if (best < 0) {
      break;
    }
    const angle = Math.floor(best / across) - MAX_SLOPE;
    const offset = best % across;
    const slope = angle / SLOPE_STEPS;
    lines.push({ slope, start: offset + 0.5 - centre * slope, sign: Math.sign(votes[best]) });
    // Remove nearby versions of the same edge.
    for (let i = -6; i <= 6; i++) {
      const row = angle + MAX_SLOPE + i;
      if (row >= 0 && row <= 2 * MAX_SLOPE) {
        votes.fill(0, row * across + Math.max(0, offset - 5), row * across + Math.min(across, offset + 6));
      }
    }
  }
  return lines.sort((left, right) => left.start + left.slope * centre - (right.start + right.slope * centre));
}

function intersect(vertical: Line, horizontal: Line): [number, number] {
  const x = (vertical.start + vertical.slope * horizontal.start) / (1 - vertical.slope * horizontal.slope);
  return [x, horizontal.start + horizontal.slope * x];
}

/** Check the span between the actual corners. An extension of a window or
 * ceiling line can otherwise look like the edge of the board. */
function supported({ gray, across, step, stride }: Axis, line: Line, from: number, to: number) {
  let count = 0;
  for (let i = 0; i < 20; i++) {
    const row = Math.round(from + ((i + 0.5) / 20) * (to - from));
    const col = Math.round(line.start + row * line.slope);
    if (col >= 1 && col < across - 1) {
      const at = row * stride + col * step;
      if ((gray[at + step] - gray[at - step]) * line.sign >= MIN_STEP) {
        count++;
      }
    }
  }
  return count >= 11;
}

function pairs(lines: Line[]): [Line, Line][] {
  return lines.flatMap((first, i) => lines.slice(i + 1).map((second): [Line, Line] => [first, second]));
}

/** An editable suggestion for a layout without a learned matcher. The four
 * corners are the full panel bounds in frame pixels, clockwise from top left.
 * The score ranks frames only. Never skip review on boundary evidence alone. */
export function findPanelEdges(image: PixelImage, map: HoldMap): { quad: Quad; score: number } | null {
  const { width, height } = image;
  if (!(width >= 48 && height >= 48 && image.data.length === width * height * 4)) {
    return null;
  }
  const locations = sampleLocations(map);
  if (locations.length < 8) {
    return null;
  }
  const { gray, cols, rows } = thumbnail(image);
  const vertical = { gray, across: cols, along: rows, step: 1, stride: cols };
  const horizontal = { gray, across: rows, along: cols, step: cols, stride: 1 };
  const sides = pairs(panelLines(vertical));
  if (!sides.length) {
    return null;
  }
  const ends = pairs(panelLines(horizontal));
  let best: { quad: Quad; score: number } | null = null;
  for (const [left, right] of sides) {
    for (const [top, bottom] of ends) {
      const tl = intersect(left, top);
      const tr = intersect(right, top);
      const br = intersect(right, bottom);
      const bl = intersect(left, bottom);
      const corners = [tl, tr, br, bl];
      const area = quadDoubleArea(corners) / (2 * cols * rows);
      if (
        area < 0.1 ||
        Math.min(tr[0] - tl[0], br[0] - bl[0], bl[1] - tl[1], br[1] - tr[1]) < 24 ||
        corners.some(([x, y]) => x < 0 || x > cols - 1 || y < 0 || y > rows - 1) ||
        !isSolvableAnchorQuad(corners) ||
        !supported(vertical, left, tl[1], bl[1]) ||
        !supported(vertical, right, tr[1], br[1]) ||
        !supported(horizontal, top, tl[0], tr[0]) ||
        !supported(horizontal, bottom, bl[0], br[0])
      ) {
        continue;
      }
      const quad = corners.map(([x, y]): [number, number] => [
        ((x + 0.5) * width) / cols - 0.5,
        ((y + 0.5) * height) / rows - 0.5,
      ]);
      const score = holdEvidence(image, map, locations, quad) * Math.sqrt(area);
      if (score > (best?.score ?? 0)) {
        best = { quad, score };
      }
    }
  }
  return best;
}

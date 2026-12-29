import { multiply, type Homography } from '@boardsesh/spray-wall-geometry';
import { fitPlane, plausible, spansBoard } from './board-fit';
import type { PixelImage } from './features';
import type { Prediction } from './registration-net';

// The filters describe local *contrast* at odd pixels on a 144-square
// board. Each 16-square region casts one vote, regardless of hold density.
const SIDE = 144;
const MARGIN = 16;
const WIDTH = SIDE + 2 * MARGIN;
const STRIDE = SIDE / 2;

function rectify(image: PixelImage, fit: Homography) {
  const { width, height, data } = image;
  const scale = Math.max(width, height);
  const gray = new Float32Array(WIDTH * WIDTH).fill(-1);
  const response = new Float32Array(gray.length);
  for (let j = 0; j < WIDTH; j++) {
    const v = (j - MARGIN) / SIDE;
    const startX = fit[1] * v + fit[2];
    const startY = fit[4] * v + fit[5];
    const startZ = fit[7] * v + fit[8];
    for (let i = 0; i < WIDTH; i++) {
      const u = (i - MARGIN) / SIDE;
      const gain = scale / (fit[6] * u + startZ);
      const x = (fit[0] * u + startX) * gain - 0.5;
      const y = (fit[3] * u + startY) * gain - 0.5;
      if (!(x >= 0 && y >= 0 && x < width - 1 && y < height - 1)) {
        continue;
      }
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const dx = x - ix;
      const dy = y - iy;
      const p = (iy * width + ix) * 4;
      const q = p + width * 4;
      const tl = data[p] + 2 * data[p + 1] + data[p + 2];
      const tr = data[p + 4] + 2 * data[p + 5] + data[p + 6];
      const bl = data[q] + 2 * data[q + 1] + data[q + 2];
      const br = data[q + 4] + 2 * data[q + 5] + data[q + 6];
      gray[j * WIDTH + i] = ((tl + dx * (tr - tl)) * (1 - dy) + (bl + dx * (br - bl)) * dy) / 4;
    }
  }
  const offsets = [3, -3, WIDTH * 3, -WIDTH * 3, 2 * WIDTH + 2, 2 * WIDTH - 2, -2 * WIDTH + 2, -2 * WIDTH - 2];
  for (let y = 3; y < WIDTH - 3; y++) {
    for (let x = 3; x < WIDTH - 3; x++) {
      const index = y * WIDTH + x;
      if (gray[index] < 0) {
        continue;
      }
      let sum = 0;
      let spread = 70;
      for (let k = 0; k < offsets.length; k++) {
        const neighbour = gray[index + offsets[k]];
        if (neighbour < 0) {
          continue;
        }
        const diff = gray[index] - neighbour;
        sum += diff;
        spread += Math.abs(diff);
      }
      response[index] = sum / spread;
    }
  }
  return response;
}

function scoreAt(pixels: Float32Array, weights: Int8Array, at: number, first: number, norm: number) {
  let sum = 0;
  let energy = 0.3;
  for (let j = 0; j < 8; j++) {
    for (let k = 0; k < 8; k++) {
      const sample = pixels[at + k * 2];
      sum += weights[first + k] * sample;
      energy += sample * sample;
    }
    first += STRIDE;
    at += 2 * WIDTH;
  }
  return sum / Math.sqrt(energy * norm);
}

function findPatch(pixels: Float32Array, weights: Int8Array, x: number, y: number, radius: number) {
  const first = (y * STRIDE + x) / 2;
  const origin = (MARGIN + 1 + y) * WIDTH + MARGIN + 1 + x;
  let norm = 0;
  for (let j = 0; j < 8; j++) {
    for (let k = 0; k < 8; k++) {
      norm += weights[first + j * STRIDE + k] ** 2;
    }
  }
  if (norm < 5000) {
    return null;
  }
  let best = 0;
  let left = 0;
  let top = 0;
  const search = (dx: number, dy: number) => {
    const corr = scoreAt(pixels, weights, origin + dy * WIDTH + dx, first, norm);
    const score = corr - 0.00065 * (dy * dy + dx * dx);
    if (score > best) {
      best = score;
      left = dx;
      top = dy;
    }
  };
  const step = radius > 4 ? 2 : 1;
  for (let dy = -radius; dy <= radius; dy += step) {
    for (let dx = -radius; dx <= radius; dx += step) {
      search(dx, dy);
    }
  }
  if (step === 2) {
    const [cx, cy] = [left, top];
    for (let dy = cy - 1; dy <= cy + 1; dy++) {
      for (let dx = cx - 1; dx <= cx + 1; dx++) {
        search(dx, dy);
      }
    }
  }
  if (best < 0.34) {
    return null;
  }
  const peak = origin + top * WIDTH + left;
  const centre = scoreAt(pixels, weights, peak, first, norm);
  const adjust = (offset: number) => {
    const before = scoreAt(pixels, weights, peak - offset, first, norm);
    const after = scoreAt(pixels, weights, peak + offset, first, norm);
    const curvature = 2 * centre - before - after;
    return curvature > 0.01 ? Math.max(-0.5, Math.min(0.5, (0.5 * (after - before)) / curvature)) : 0;
  };
  return {
    x: (x + 8) / SIDE,
    y: (y + 8) / SIDE,
    u: (x + 8 + left + adjust(1)) / SIDE,
    v: (y + 8 + top + adjust(WIDTH)) / SIDE,
    weight: best ** 5,
  };
}

async function shifts(pixels: Float32Array, weights: Int8Array, radius: number, pause: () => Promise<void> | null) {
  const matches: Prediction[] = [];
  for (let y = 0; y < SIDE; y += 16) {
    const pending = pause();
    if (pending) {
      await pending;
    }
    for (let x = 0; x < SIDE; x += 16) {
      const match = findPatch(pixels, weights, x, y, radius);
      if (match) {
        matches.push(match);
      }
    }
  }
  return matches;
}

// A repeated pattern can place nearly every ring on a hold, just one
// position off. Require the entire view to favour this particular row
// and column, including the staggered half steps on dense boards.
export function alignmentMargin(pixels: Float32Array, weights: Int8Array, scope: string) {
  const moon = scope.startsWith('moonboard-');
  const across = moon ? 13 : 8;
  const down = scope === 'moonboard-6' || scope === 'moonboard-7' ? 12 * WIDTH : 8 * WIDTH;
  const offsets = [0, across, -across, down, -down];
  if (!moon) {
    offsets.push(4 + 4 * WIDTH, 4 - 4 * WIDTH, -4 + 4 * WIDTH, -4 - 4 * WIDTH);
  }
  const scores = offsets.map((offset) => correlation(pixels, weights, offset));
  return scores[0] - Math.max(...scores.slice(1));
}

function correlation(pixels: Float32Array, weights: Int8Array, offset: number) {
  let sum = 0;
  let energy = 1;
  let norm = 1;
  let pos = 0;
  for (let y = MARGIN + 1; y < MARGIN + SIDE; y += 2) {
    let at = y * WIDTH + MARGIN + 1 + offset;
    for (let x = 0; x < STRIDE; x++, at += 2) {
      const weight = weights[pos++];
      if (!weight) {
        continue;
      }
      const sample = pixels[at];
      sum += sample * weight;
      norm += weight * weight;
      energy += sample * sample;
    }
  }
  return sum / Math.sqrt(energy * norm);
}

// A cropped Kilter Original can line up on the wrong set of bolts. Compare
// the hold shapes across the visible panel up to two rows/columns away.
async function strongerPattern(
  pixels: Float32Array,
  weights: Int8Array,
  fit: Homography,
  pause: () => Promise<void> | null,
) {
  let best = correlation(pixels, weights, 0);
  let second = -Infinity;
  let across = 0;
  let down = 0;
  for (let y = -MARGIN; y <= MARGIN; y += 4) {
    const pending = pause();
    if (pending) {
      await pending;
    }
    for (let x = -MARGIN; x <= MARGIN; x += 4) {
      if ((x === 0 && y === 0) || (x + y) % 8 !== 0) {
        continue;
      }
      const score = correlation(pixels, weights, y * WIDTH + x);
      if (score > best) {
        second = best;
        best = score;
        across = x;
        down = y;
      } else {
        second = Math.max(second, score);
      }
    }
  }
  if ((!across && !down) || best < 0.4 || best - second < 0.08) {
    return null;
  }
  return multiply(fit, [1, 0, across / SIDE, 0, 1, down / SIDE, 0, 0, 1]);
}

/** The network places the plane roughly. Find small displacements in rectified
 * space, then refit a *single* plane. A person can't move individual holds. */
export async function refinePlane(
  image: PixelImage,
  initial: Homography,
  weights: Int8Array,
  pause: () => Promise<void> | null,
  scope: string,
) {
  let fit = initial;
  for (const radius of [10, 4, 2]) {
    const pending = pause();
    if (pending) {
      await pending;
    }
    const votes = await shifts(rectify(image, fit), weights, radius, pause);
    if (!spansBoard(votes)) {
      break;
    }
    const motion = fitPlane(votes, [0.04, 0.023, 0.016, 0.012, 0.01]);
    if (!motion) {
      break;
    }
    const next = multiply(fit, motion);
    if (!plausible(next)) {
      break;
    }
    fit = next;
  }
  const pending = pause();
  if (pending) {
    await pending;
  }
  async function assess(plane: Homography, pixels: Float32Array) {
    const final = await shifts(pixels, weights, 2, pause);
    const margin = alignmentMargin(pixels, weights, scope);
    const support = final.filter(({ x, y, u, v }) => Math.hypot(u - x, v - y) < 1.7 / SIDE);
    const evidence = support.reduce((sum, match) => sum + match.weight ** 0.4, 0);
    return { fit: plane, evidence, margin, support: support.length, total: final.length, spread: spansBoard(support) };
  }
  const pixels = rectify(image, fit);
  const original = await assess(fit, pixels);
  if (scope === 'kilter-1' && original.margin < 0.12 && original.evidence >= 12 && original.spread) {
    const alternative = await strongerPattern(pixels, weights, fit, pause);
    if (alternative && plausible(alternative)) {
      const pending = pause();
      if (pending) {
        await pending;
      }
      const shifted = await assess(alternative, rectify(image, alternative));
      if (
        shifted.spread &&
        shifted.evidence >= 12 &&
        shifted.support >= shifted.total * 0.9 &&
        shifted.margin >= 0.12
      ) {
        return { ...shifted, corrected: true };
      }
    }
  }
  return original;
}

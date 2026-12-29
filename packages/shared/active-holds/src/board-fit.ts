import { invert, mapPoint, type Homography } from '@boardsesh/spray-wall-geometry';
import type { Prediction } from './registration-net';

// Solve the eight weighted normal equations with partial pivoting. Both
// planes are normalised to order one. A line of matches isn't a board.
function solve(equations: Float64Array[]) {
  for (let column = 0; column < 8; column++) {
    let pivot = column;
    for (let i = column + 1; i < 8; i++) {
      if (Math.abs(equations[i][column]) > Math.abs(equations[pivot][column])) {
        pivot = i;
      }
    }
    const row = equations[pivot];
    equations[pivot] = equations[column];
    equations[column] = row;
    const divisor = row[column];
    if (!(Math.abs(divisor) > 1e-9)) {
      return null;
    }
    for (let j = column; j < 9; j++) {
      row[j] /= divisor;
    }
    for (let i = 0; i < 8; i++) {
      if (i === column) {
        continue;
      }
      const scale = equations[i][column];
      for (let j = column; j < 9; j++) {
        equations[i][j] -= scale * row[j];
      }
    }
  }
  return [...equations.map((row) => row[8]), 1];
}

function leastSquares(matches: Prediction[], previous: Homography | null, radius: number) {
  const equations = Array.from({ length: 8 }, () => new Float64Array(9));
  const add = (row: number[], weight: number) => {
    for (let i = 0; i < 8; i++) {
      if (row[i] === 0) {
        continue;
      }
      const scale = weight * row[i];
      for (let j = i; j < 9; j++) {
        equations[i][j] += scale * row[j];
      }
    }
  };
  for (const { x, y, u, v, weight } of matches) {
    let multiplier = weight;
    if (previous) {
      const [a, b] = mapPoint(previous, x, y);
      const distance = ((a - u) ** 2 + (b - v) ** 2) / (radius * radius);
      const depth = previous[6] * x + previous[7] * y + previous[8];
      multiplier /= (1 + distance) ** 2 * Math.max(0.1, depth * depth);
    }
    add([x, y, 1, 0, 0, 0, -x * u, -y * u, u], multiplier);
    add([0, 0, 0, x, y, 1, -x * v, -y * v, v], multiplier);
  }
  for (let i = 1; i < 8; i++) {
    for (let j = 0; j < i; j++) {
      equations[i][j] = equations[j][i];
    }
  }
  return solve(equations);
}

/** Iteratively downweight unrelated objects, occluding limbs and local outliers. */
export function fitPlane(matches: Prediction[], radii: number[]): Homography | null {
  if (matches.length < 6) {
    return null;
  }
  let fit = leastSquares(matches, null, 1);
  for (const radius of radii) {
    if (!fit) {
      return null;
    }
    fit = leastSquares(matches, fit, radius);
  }
  return fit;
}

export function spansBoard(matches: readonly Pick<Prediction, 'u' | 'v'>[]) {
  if (matches.length < 6) {
    return false;
  }
  let minU = 1;
  let minV = 1;
  let maxU = 0;
  let maxV = 0;
  let occupied = 0;
  for (const { u, v } of matches) {
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
    occupied |= 1 << (Math.floor(u * 3) + 3 * Math.floor(v * 3));
  }
  let regions = 0;
  while (occupied) {
    regions++;
    occupied &= occupied - 1;
  }
  return regions >= 4 && maxU - minU > 0.32 && maxV - minV > 0.34;
}

// A projected patch must face the camera, have a finite scale and keep
// the left/right and top/bottom order of an upright board video.
export function plausible(fit: Homography) {
  const depth = fit[8] + (fit[6] + fit[7]) * 0.5;
  for (const u of [0.14, 0.86]) {
    for (const v of [0.14, 0.86]) {
      if ((fit[6] * u + fit[7] * v + fit[8]) / depth < 0.24) {
        return false;
      }
      const [x, y] = mapPoint(fit, u, v);
      const [right, drop] = mapPoint(fit, u + 0.01, v);
      const [side, bottom] = mapPoint(fit, u, v + 0.01);
      const dx = right - x;
      const dy = bottom - y;
      if (!(dx > 0.0005 && dy > 0.0005 && dx < 0.05 && dy < 0.05)) {
        return false;
      }
      if (Math.abs(drop - y) > dx * 1.3 || Math.abs(side - x) > dy * 1.3) {
        return false;
      }
      if (dx * dy - (side - x) * (drop - y) < 0.3 * dx * dy) {
        return false;
      }
    }
  }
  return true;
}

export function initialPlane(predictions: Prediction[]) {
  const votes = predictions.filter(({ weight }) => weight > 0.019);
  if (votes.length < 15 || !spansBoard(votes)) {
    return null;
  }
  const inverse = fitPlane(votes, [0.12, 0.08, 0.05, 0.04, 0.035]);
  if (!inverse) {
    return null;
  }
  const inliers = votes.filter(({ u, v, x, y }) => {
    const [a, b] = mapPoint(inverse, x, y);
    return Math.hypot(a - u, b - v) < 0.046;
  });
  if (inliers.length < Math.max(12, votes.length * 0.35) || !spansBoard(inliers)) {
    return null;
  }
  try {
    const fit = invert(inverse);
    if (!plausible(fit)) {
      return null;
    }
    const support = inliers.reduce((sum, match) => sum + match.weight, 0) / votes.length;
    return { fit, support, count: inliers.length };
  } catch {
    return null;
  }
}

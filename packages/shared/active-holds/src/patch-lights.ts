import type { Lighting, Scan } from './detect';
import type { PixelImage } from './features';
import type { Cell } from './grid';
import { layouts } from './patch-model';
import { patchPredictor } from './patch-net';
import { peakWindow } from './peak-window';

const sigmoid = (logit: number) => 1 / (1 + Math.exp(-logit));

// A dim pinpoint can fall between samples in a 15px crop. Preserve a
// strong native reading if a small peak sits within the centre window.
function pinpoint({ data, width, height }: PixelImage, { x, y, spacing }: Cell) {
  const brightness = (index: number) =>
    (Math.max(data[index], data[index + 1], data[index + 2]) * data[index + 3]) / 255;
  const radius = Math.min(2, spacing * 0.1);
  const stride = width * 4;
  for (let row = Math.max(1, Math.ceil(y - radius)); row <= Math.min(height - 2, y + radius); row++) {
    for (let col = Math.max(1, Math.ceil(x - radius)); col <= Math.min(width - 2, x + radius); col++) {
      if ((x - col) ** 2 + (y - row) ** 2 > radius ** 2) {
        continue;
      }
      const at = (row * width + col) * 4;
      const surround =
        (brightness(at - 4) + brightness(at + 4) + brightness(at - stride) + brightness(at + stride)) / 4;
      if (brightness(at) - surround >= 64) {
        return true;
      }
    }
  }
  return false;
}

/** Refine the freshly measured scores in place without moving a single
 * position or changing the caller's order. Untrained layouts and tiny
 * crops keep their original detector. */
export function rescoreLights(
  image: PixelImage,
  cells: Cell[],
  scores: Scan[],
  layout: string,
  lighting: Exclude<Lighting, 'diffuse'>,
  warmth?: number[],
) {
  const profile = layouts.indexOf(layout);
  if (profile < 0 || scores.length < 24) {
    return;
  }
  const order = scores.map((_, index) => index);
  order.sort((a, b) => scores[b].score - scores[a].score);
  const predict = patchPredictor(image, profile, lighting);
  // On MoonBoard reserve 16 of the 48 patch checks to distinguish LEDs
  // from reflections at the resolution of the original frame.
  const usePeaks = lighting === 'point' && layout.startsWith('moonboard-');
  const limit = usePeaks ? 32 : 48;
  for (let i = 0; i < order.length; i++) {
    const index = order[i];
    const scan = scores[index];
    if (i >= limit) {
      scan.score = 0;
      continue;
    }
    if (scan.score >= 0.99 || (lighting === 'point' && scan.score >= 0.7 && pinpoint(image, cells[index]))) {
      continue;
    }
    const prior = Math.max(0.000001, Math.min(0.999999, scan.score));
    scan.score = sigmoid(0.35 * Math.log(prior / (1 - prior)) + 0.65 * (predict(cells[index]) - 0.5));
  }

  if (usePeaks) {
    const peak = patchPredictor(image, profile, 'peak');
    const shortlist = order.slice(0, limit).sort((a, b) => scores[b].score - scores[a].score);
    for (const index of shortlist.slice(0, 16)) {
      const scan = scores[index];
      // A single sharp pixel could disappear at the wider sampling step.
      if (scan.score >= 0.99 || (scan.score >= 0.7 && pinpoint(image, cells[index]))) {
        continue;
      }
      const prior = Math.max(0.000001, scan.score);
      const strength = peak(peakWindow(image, cells[index]));
      scan.score = sigmoid(0.65 * Math.log(prior / (1 - prior)) + 0.35 * (strength - 0.8));
    }
    return;
  }
  if (!warmth) {
    return;
  }
  // Yellow feet on Homewall can fall outside the entire first shortlist.
  // Rank them independently. A dim foot can still help distinguish two
  // climbs when it falls below the threshold for a visible mark.
  const foot = patchPredictor(image, profile, 'foot');
  order.sort((a, b) => warmth[b] - warmth[a]);
  for (const [rank, index] of order.slice(0, 32).entries()) {
    if (warmth[index] < 35) {
      break;
    }
    const cell = cells[index];
    let evidence = foot(cell);
    // The kickboard can sit at another angle. A small, penalised offset
    // checks warm rims near the edge without changing the grid itself.
    if (rank < 10 && warmth[index] >= 55 && evidence > 0 && evidence < 4) {
      const { x, y, spacing } = cell;
      const step = spacing / 4;
      for (const dx of [-step, 0, step]) {
        for (const dy of [-step, 0, step]) {
          if (dx === 0 && dy === 0) {
            continue;
          }
          evidence = Math.max(evidence, foot({ x: x + dx, y: y + dy, spacing }) - 0.7);
        }
      }
    }
    const score = sigmoid(evidence - 3.15);
    scores[index].score = Math.max(score, scores[index].score);
  }
}

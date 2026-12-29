import { mapPoint, squareToQuad, type Homography, type Quad } from '@boardsesh/spray-wall-geometry';
import { expandLayers, runLayers, type Convolution } from './convolution';
import type { PixelImage } from './features';
import type { LightSignal } from './light-search';

const SIDE = 160;
const PITCH = 8;
const COLUMNS = 11;
let model: Convolution[] | undefined;
type Pause = () => Promise<void> | null;

// The application gives the four outside LED positions, in frame widths.
// The training image has eight pixels per position, with A1 at output
// (4, 18). Sample 0.33 rows above the LED towards the body of the hold.
export async function sampleMoonFrame(
  { width, height, data }: PixelImage,
  plane: Homography,
  rows: 12 | 18,
  pause: Pause,
) {
  const pixels = new Float32Array(SIDE * SIDE * 3);
  pixels.fill(-112 / 64);
  let darkest = Infinity;
  let brightest = -Infinity;
  let write = 0;
  for (let row = 0; row < SIDE; row++) {
    const pending = pause();
    if (pending) {
      await pending;
    }
    const v = (row / PITCH + rows - 19.33) / (rows - 1);
    for (let col = 0; col < SIDE; col++, write += 3) {
      const u = (col / PITCH - 4) / (COLUMNS - 1);
      if (plane[6] * u + plane[7] * v + plane[8] <= 0) {
        continue;
      }
      const [nx, ny] = mapPoint(plane, u, v);
      const x = nx * width - 0.5;
      const y = ny * width - 0.5;
      if (!(x >= 0 && x < width - 1 && y >= 0 && y < height - 1)) {
        continue;
      }
      const left = Math.floor(x);
      const top = Math.floor(y);
      const horizontal = x - left;
      const vertical = y - top;
      const first = (top * width + left) * 4;
      const below = first + width * 4;
      const a = (1 - horizontal) * (1 - vertical) * data[first + 3];
      const b = horizontal * (1 - vertical) * data[first + 7];
      const c = (1 - horizontal) * vertical * data[below + 3];
      const d = horizontal * vertical * data[below + 7];
      for (let channel = 0; channel < 3; channel++) {
        const pixel =
          (a * data[first + channel] +
            b * data[first + 4 + channel] +
            c * data[below + channel] +
            d * data[below + 4 + channel]) /
          255;
        pixels[write + channel] = (pixel - 112) / 64;
      }
      // Ignore padding in this check. A cropped blank wall still has a
      // sharp border in the rectified image.
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        const level = pixels[write] + pixels[write + 1] + pixels[write + 2];
        darkest = Math.min(darkest, level);
        brightest = Math.max(brightest, level);
      }
    }
  }
  return brightest - darkest >= 0.5 ? { pixels, side: SIDE, depth: 3 } : null;
}

export type FrameRanking = {
  anchors: number[];
  weights: Record<number, number>;
};

function odds(score: number) {
  const probability = Math.min(0.999999, Math.max(0.000001, score));
  return Math.log(probability / (1 - probability));
}

/** Position evidence can suggest a climb even when nothing can be marked
 * as a light. Keep it separate from the LED scores and all manual picks. */
export function rankMoonFrame(
  signals: readonly LightSignal[],
  context: (holdId: number) => number,
): FrameRanking | null {
  if (signals.length < 24) {
    return null;
  }
  const lights = [...signals].sort((a, b) => b.score - a.score);
  const baseline = odds(Math.max(0.01, lights[6].score));
  const candidates = signals
    .map(({ holdId, score }) => {
      const extra = Math.min(10, Math.max(0, odds(score) - baseline));
      const visual = Math.min(7, Math.max(0, context(holdId) - 1));
      // Two bright spots alone can clear the catalogue threshold. Only
      // boost positions supported by the frame model itself.
      return { holdId, weight: visual > 0 ? visual + 0.6 * extra : 0 };
    })
    .filter(({ weight }) => weight > 0)
    .sort((a, b) => b.weight - a.weight);
  if (candidates.length < 2) {
    return null;
  }
  return {
    anchors: candidates.slice(0, 5).map(({ holdId }) => holdId),
    weights: Object.fromEntries(candidates.slice(0, 24).map(({ holdId, weight }) => [holdId, weight])),
  };
}

export async function moonFrameRanking(
  image: PixelImage,
  rows: 12 | 18,
  corners: Quad,
  signals: readonly LightSignal[],
  pause: Pause,
) {
  if (
    signals.length < 24 ||
    corners.length !== 4 ||
    image.width < 32 ||
    image.height < 32 ||
    image.data.length !== image.width * image.height * 4 ||
    signals.some(
      ({ holdId, score }) =>
        !Number.isInteger(holdId) || holdId < 1 || holdId > rows * COLUMNS || !(score >= 0 && score <= 1),
    ) ||
    new Set(signals.map(({ holdId }) => holdId)).size !== signals.length
  ) {
    return null;
  }
  const plane = squareToQuad(corners);
  if (!plane.every(Number.isFinite)) {
    return null;
  }
  const input = await sampleMoonFrame(image, plane, rows, pause);
  if (!input) {
    return null;
  }
  if (!model) {
    const { layers } = await import('./moon-context-model');
    model ??= await expandLayers(layers, pause);
  }
  const result = await runLayers(input, model, 0, pause);
  return rankMoonFrame(signals, (id) => {
    const row = 18 - Math.floor((id - 1) / COLUMNS);
    const col = 4 + ((id - 1) % COLUMNS);
    return result.pixels[(row * result.side + col) * result.depth];
  });
}

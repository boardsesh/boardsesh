import { mapPoint, type Homography } from '@boardsesh/spray-wall-geometry';
import type { PixelImage } from './features';
import type { Prediction } from './registration-net';

// The training view puts the board in the central three quarters of the
// square. The border keeps nearby holds visible when the first fit is off.
const EXTENT = 0.75;
const BORDER = (1 - EXTENT) / 2;
const SAMPLES = [0.25, 0.75];

/**
 * Look straight at an approximate board plane. A predicted image point
 * must travel back through that same plane before fitting in the video.
 * Both image axes use fractions of the original frame's longer side.
 */
export async function rectifiedView(
  { width, height, data }: PixelImage,
  fit: Homography,
  side: number,
  pause: () => Promise<void> | null,
) {
  const length = Math.max(width, height);
  const pixels = new Uint8ClampedArray(side * side * 4);
  const panel = side * EXTENT;
  const border = side * BORDER;
  const centreDepth = (fit[6] + fit[7]) / 2 + fit[8];
  let write = 0;
  for (let row = 0; row < side; row++) {
    const pending = pause();
    if (pending) {
      await pending;
    }
    for (let col = 0; col < side; col++) {
      let red = 0;
      let green = 0;
      let blue = 0;
      for (const dy of SAMPLES) {
        const v = (row + dy - border) / panel;
        for (const dx of SAMPLES) {
          const u = (col + dx - border) / panel;
          const depth = fit[6] * u + fit[7] * v + fit[8];
          if (depth * centreDepth <= 0) {
            continue;
          }
          const x = Math.floor(((fit[0] * u + fit[1] * v + fit[2]) * length) / depth);
          const y = Math.floor(((fit[3] * u + fit[4] * v + fit[5]) * length) / depth);
          if (x >= 0 && y >= 0 && x < width && y < height) {
            const at = (width * y + x) * 4;
            red += data[at];
            green += data[at + 1];
            blue += data[at + 2];
          }
        }
      }
      pixels[write++] = red / 4;
      pixels[write++] = green / 4;
      pixels[write++] = blue / 4;
      pixels[write++] = 255;
    }
  }

  return {
    image: { width: side, height: side, data: pixels },
    originalPositions(predictions: readonly Prediction[]): Prediction[] {
      const positions: Prediction[] = [];
      for (const vote of predictions) {
        const u = (vote.x - BORDER) / EXTENT;
        const v = (vote.y - BORDER) / EXTENT;
        if ((fit[6] * u + fit[7] * v + fit[8]) * centreDepth <= 0) {
          continue;
        }
        const [x, y] = mapPoint(fit, u, v);
        if (x >= 0 && y >= 0 && x * length < width && y * length < height) {
          positions.push({ ...vote, x, y });
        }
      }
      return positions;
    },
  };
}

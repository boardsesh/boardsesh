import type { Cell } from './grid';
import type { PixelImage } from './features';

// Pick the point with the most contrast in any channel, penalising reflections near the edge.
export function peakWindow({ data, width, height }: PixelImage, { x, y, spacing }: Cell) {
  // Keep the peak local to this projected LED. The original cell still owns
  // the displayed centre and all hit testing.
  const radius = Math.max(2, Math.min(14, spacing * 0.28));
  let best = -Infinity;
  let centreX = x;
  let centreY = y;
  for (let row = Math.max(0, Math.ceil(y - radius)); row <= Math.min(height - 1, y + radius); row++) {
    for (let col = Math.max(0, Math.ceil(x - radius)); col <= Math.min(width - 1, x + radius); col++) {
      const d2 = ((x - col) ** 2 + (y - row) ** 2) / (radius * radius);
      if (d2 > 1) {
        continue;
      }
      const index = 4 * (row * width + col);
      const gain = data[index + 3] / 255;
      const peak = Math.max(data[index], data[index + 1], data[index + 2]) * gain;
      // Even with a black surround the contrast cannot exceed the peak.
      if (peak * 2.65 - 36 * d2 <= best) {
        continue;
      }
      let red = 0;
      let green = 0;
      let blue = 0;
      let count = 0;
      const end = Math.min(width - 1, col + 2);
      for (let v = Math.max(0, row - 2); v <= Math.min(height - 1, row + 2); v++) {
        for (let u = Math.max(0, col - 2); u <= end; u++) {
          const offset = (v * width + u) * 4;
          const alpha = data[offset + 3] / 255;
          red += data[offset] * alpha;
          green += data[offset + 1] * alpha;
          blue += data[offset + 2] * alpha;
          count++;
        }
      }
      const excess = Math.max(
        data[index] * gain - red / count,
        data[index + 1] * gain - green / count,
        data[index + 2] * gain - blue / count,
      );
      const score = peak + 1.65 * excess - 36 * d2;
      if (score > best) {
        best = score;
        centreX = col;
        centreY = row;
      }
    }
  }
  return { x: centreX, y: centreY, spacing };
}

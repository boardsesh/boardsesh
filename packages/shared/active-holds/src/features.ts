import type { Cell } from './grid';

export type PixelImage = { width: number; height: number; data: Uint8ClampedArray };

function read(image: PixelImage, x: number, y: number): number[] {
  const offset = 4 * (y * image.width + x);
  const gain = image.data[offset + 3] / (255 * 255);
  return [image.data[offset] * gain, image.data[offset + 1] * gain, image.data[offset + 2] * gain];
}

function ring(image: PixelImage, x: number, y: number, radius: number) {
  const mean = [0, 0, 0];
  let count = 0;
  let light = 0;
  let brightest = 0;
  for (let direction = 0; direction < 16; direction++) {
    const angle = (direction * Math.PI) / 8;
    const col = x + Math.round(radius * Math.cos(angle));
    const row = y + Math.round(radius * Math.sin(angle));
    if (col < 0 || row < 0 || col >= image.width || row >= image.height) {
      continue;
    }
    const pixel = read(image, col, row);
    for (let channel = 0; channel < 3; channel++) {
      mean[channel] += pixel[channel];
    }
    const peak = Math.max(...pixel);
    light += peak;
    brightest = Math.max(brightest, peak);
    count++;
  }
  const divisor = Math.max(1, count);
  return { rgb: mean.map((part) => part / divisor), light: light / divisor, brightest };
}

const chroma = (rgb: number[]) => Math.max(...rgb) - Math.min(...rgb);

// Look for a compact emitter rather than the average colour of an entire hold.
// Use the local lattice pitch so foreshortening changes the window on each row.
export function features(image: PixelImage, cell: Cell): number[] {
  const { x, y, spacing } = cell;
  const radius = Math.min(48, Math.max(2, spacing * 0.27));
  const background = ring(image, Math.round(x), Math.round(y), radius).rgb;
  let peakX = Math.round(x);
  let peakY = Math.round(y);
  let best = -Infinity;
  let distance = 0;
  const { width, height, data } = image;
  for (let row = Math.max(0, Math.ceil(y - radius)); row <= Math.min(height - 1, y + radius); row++) {
    for (let col = Math.max(0, Math.ceil(x - radius)); col <= Math.min(width - 1, x + radius); col++) {
      const squared = ((col - x) ** 2 + (row - y) ** 2) / (radius * radius);
      if (squared > 1) {
        continue;
      }
      const index = 4 * (row * width + col);
      const red = data[index];
      const green = data[index + 1];
      const blue = data[index + 2];
      // Look for a peak in any channel. A saturated blue LED on pale plywood
      // can have a lower luminance than its surroundings.
      const excess = Math.max(red - background[0] * 255, green - background[1] * 255, blue - background[2] * 255);
      const light = Math.max(red, green, blue) + 0.45 * excess;
      const score = light * (data[index + 3] / 255) - 28 * squared;
      if (score > best) {
        peakX = col;
        peakY = row;
        best = score;
        distance = squared;
      }
    }
  }
  const peak = read(image, peakX, peakY);
  const glow = ring(image, peakX, peakY, Math.max(1, radius * 0.25));
  const surround = ring(image, peakX, peakY, radius * 0.85);
  const inner = ring(image, peakX, peakY, Math.max(1, radius * 0.5));
  // Relative headroom keeps small changes on a bright wall visible.
  const relativePeak = Math.max(
    ...peak.map((part, channel) => (part - surround.rgb[channel]) / Math.max(0.15, 1 - surround.rgb[channel])),
  );
  const intensity = Math.max(...peak);
  const delta = peak.map((part, channel) => part - surround.rgb[channel]);
  const halo = glow.rgb.map((part, channel) => part - surround.rgb[channel]);
  return [
    intensity,
    Math.min(...peak),
    intensity - glow.light,
    intensity - surround.light,
    intensity - surround.brightest,
    Math.max(...delta),
    Math.min(...delta),
    chroma(halo),
    Math.max(...halo),
    chroma(glow.rgb),
    distance,
    chroma(inner.rgb),
    chroma(peak),
    intensity - inner.light,
    intensity - inner.brightest,
    chroma(delta),
    chroma(inner.rgb.map((part, channel) => part - surround.rgb[channel])),
    relativePeak,
    relativePeak * chroma(peak),
  ];
}

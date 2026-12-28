import type { PixelImage } from './features';
import type { Cell } from './grid';

// Translucent holds light up across their face. Compare two rings relative
// to the nearest neighbour so a neighbouring light or bright clothing
// at the edge of the window can't trigger a pick by itself.
export function diffuseConfidence({ width, height, data }: PixelImage, { x, y, spacing }: Cell): number {
  function brightness(radius: number) {
    let total = 0;
    let count = 0;
    for (let direction = 0; direction < 24; direction++) {
      const angle = (direction * Math.PI) / 12;
      const col = Math.round(x + radius * Math.cos(angle));
      const row = Math.round(y + radius * Math.sin(angle));
      if (col < 0 || col >= width || row < 0 || row >= height) {
        continue;
      }
      const offset = (row * width + col) * 4;
      total += (Math.max(data[offset], data[offset + 1], data[offset + 2]) * data[offset + 3]) / 255;
      count++;
    }
    return count ? total / count : undefined;
  }
  const centre = brightness(0.22 * spacing);
  const surround = brightness(0.62 * spacing);
  if (centre === undefined || surround === undefined) {
    return 0;
  }
  // Soft caps on an 8-bit channel. Dim mode can recover a lower peak
  // or weaker contrast without accepting an equally lit surround.
  return Math.max(0, Math.min(1, centre / 224, (centre - surround) / 32));
}

function yellow(red: number, green: number, blue: number) {
  return Math.min(red, green) - 0.7 * blue + 0.32 * (green - red);
}

// A diffuser can show a thin coloured crescent anywhere around the edge of
// the hold. Measure colour against its local surround (e.g. warm plywood)
// and distinguish a group of bright pixels from a single compression speck.
export function glowFeatures(
  { width, height, data }: PixelImage,
  { x, y, spacing }: Cell,
  warmth?: number[],
): number[] {
  const radius = Math.max(3, Math.min(48, spacing * 0.64));
  let count = 0;
  const surround: number[] | undefined = warmth ? [] : undefined;
  let red = 0;
  let green = 0;
  let blue = 0;
  for (let direction = 0; direction < 32; direction++) {
    const angle = (direction * Math.PI) / 16;
    const col = Math.round(x + radius * 1.22 * Math.cos(angle));
    const row = Math.round(y + radius * 1.22 * Math.sin(angle));
    if (col < 0 || col >= width || row < 0 || row >= height) {
      continue;
    }
    const offset = (row * width + col) * 4;
    surround?.push((yellow(data[offset], data[offset + 1], data[offset + 2]) * data[offset + 3]) / 255);
    red += data[offset];
    green += data[offset + 1];
    blue += data[offset + 2];
    count++;
  }
  red /= count || 1;
  green /= count || 1;
  blue /= count || 1;
  // A yellow rim can be almost white at the centre. Track both the warm
  // pixels and their contrast with the wood in this same pass.
  const ambient = yellow(red, green, blue);
  let warmest = 0;
  let contrast = 0;
  let peak = 0;
  let strongest = 0;
  let second = 0;
  let third = 0;
  let inner = 0;
  let intensity = 0;
  let chroma = 0;
  let glow = 0;
  let samples = 0;
  const sectors = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let row = Math.max(0, Math.ceil(y - radius)); row <= Math.min(height - 1, y + radius); row++) {
    for (let col = Math.max(0, Math.ceil(x - radius)); col <= Math.min(width - 1, x + radius); col++) {
      const dx = col - x,
        dy = row - y;
      const distance = (dx * dx + dy * dy) / (radius * radius);
      if (distance > 1) {
        continue;
      }
      samples++;
      const index = 4 * (row * width + col);
      const r = data[index],
        g = data[index + 1],
        b = data[index + 2];
      // A warm rim beyond the halfway mark may belong to the next hold.
      if (warmth && Math.min(r, g) - b >= 12 && dx * dx + dy * dy < spacing * spacing * 0.25) {
        const warm = (yellow(r, g, b) * data[index + 3]) / 255;
        warmest = Math.max(warmest, warm);
        contrast = Math.max(contrast, (warm - ambient) * (1 - 0.25 * distance));
      }
      const brightness = Math.max(r, g, b);
      const colour = brightness - Math.min(r, g, b);
      const excess = Math.max(r - red, g - green, b - blue);
      const shift = excess - Math.min(r - red, g - green, b - blue);
      const change = Math.min(colour, shift);
      const strength = change * (brightness / 255) * (data[index + 3] / 255);
      const sector = (dx > 0 ? 4 : 0) + (dy > 0 ? 2 : 0) + (Math.abs(dx) > Math.abs(dy) ? 1 : 0);
      sectors[sector] = Math.max(sectors[sector], strength);
      const weighted = strength * (1 - distance * 0.43);
      if (weighted > strongest) {
        third = second;
        second = strongest;
        strongest = weighted;
        intensity = brightness;
        chroma = colour;
        peak = excess;
      } else if (weighted > second) {
        third = second;
        second = weighted;
      } else if (weighted > third) {
        third = weighted;
      }
      if (distance < 0.28) {
        inner = Math.max(inner, strength);
      }
      glow += strength * strength;
    }
  }
  if (warmth && surround) {
    // A mean alone can mistake pale plywood between dark holds for a
    // glowing rim. Require a local rise above most of the surrounding ring.
    const darker = surround.filter((level) => level + 8 < warmest).length;
    warmth.push(darker > surround.length * 0.75 ? 0.4 * warmest + 0.6 * contrast : 0);
  }
  sectors.sort((left, right) => right - left);
  return [
    strongest,
    second,
    third,
    peak,
    chroma,
    intensity,
    inner,
    sectors[1],
    sectors[2],
    sectors[4],
    Math.sqrt(glow / Math.max(1, samples)),
  ].map((part) => part / 255);
}

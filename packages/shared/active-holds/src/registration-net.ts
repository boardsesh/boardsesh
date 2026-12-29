import { bytes, expand, convolveRow, type Convolution, type Volume } from './convolution';
import type { PixelImage } from './features';
import { homewallContrast } from './homewall-model';
import { contrast, layers, layouts } from './registration-model';

export const SIDE = 192;
const CHANNELS = 3;

let network: Convolution[] | undefined;

export function lightPanelWeights() {
  return new Int8Array(bytes(homewallContrast).buffer);
}

export function registrationProfile(scope: string) {
  const index = layouts.indexOf(scope);
  if (index < 0) {
    return null;
  }
  return { index, coefficients: new Int8Array(bytes(contrast[index]).buffer) };
}

/** Average the upright RGB pixels into the same black square used for training.
 * Padding is part of the input, not a shift of the original frame. */
function input({ width, height, data }: PixelImage) {
  const scale = SIDE / Math.max(width, height);
  const cols = Math.round(width * scale);
  const rows = Math.round(height * scale);
  const left = Math.floor((SIDE - cols) / 2);
  const top = Math.floor((SIDE - rows) / 2);
  if (Math.min(cols, rows) < 32 || data.length !== width * height * 4) {
    return null;
  }
  const pixels = new Float32Array(SIDE * SIDE * CHANNELS).fill(-112 / 64);
  let previous = 0;
  let texture = 0;
  for (let y = 0; y < rows; y++) {
    const firstY = Math.floor((y * height) / rows);
    const endY = Math.max(firstY + 1, Math.floor(((y + 1) * height) / rows));
    let out = ((top + y) * SIDE + left) * CHANNELS;
    for (let x = 0; x < cols; x++) {
      const firstX = Math.floor((x * width) / cols);
      const endX = Math.max(firstX + 1, Math.floor(((x + 1) * width) / cols));
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let row = firstY; row < endY; row++) {
        for (let at = (row * width + firstX) * 4, end = (row * width + endX) * 4; at < end; at += 4) {
          red += data[at];
          green += data[at + 1];
          blue += data[at + 2];
        }
      }
      const count = (endY - firstY) * (endX - firstX);
      const luminance = (red + 2 * green + blue) / (4 * count);
      if (x && Math.abs(luminance - previous) > 8) {
        texture++;
      }
      previous = luminance;
      pixels[out++] = (red / count - 112) / 64;
      pixels[out++] = (green / count - 112) / 64;
      pixels[out++] = (blue / count - 112) / 64;
    }
  }
  return texture < rows * cols * 0.025 ? null : { pixels, left, top, cols, rows };
}

export type Prediction = { x: number; y: number; u: number; v: number; weight: number };

function coordinate(logits: Float32Array, index: number) {
  let sum = 0;
  let weighted = 0;
  let peak = 0;
  for (let i = 0; i < 25; i++) {
    const density = Math.exp(logits[index + i]);
    weighted += density * i;
    sum += density;
    peak = Math.max(peak, density);
  }
  return { position: weighted / sum / 24, certainty: peak / sum };
}

/** Regress a board coordinate (u,v) at each point (x,y) of the stride-eight
 * output. Both frame axes use the longer side as their unit. */
export async function predictBoard(image: PixelImage, layout: number, pause: () => Promise<void> | null) {
  const prepared = input(image);
  if (!prepared) {
    return [];
  }
  const { pixels, left, top, rows, cols } = prepared;
  network ??= layers.map(expand);
  let source: Volume = { pixels, side: SIDE, depth: CHANNELS };
  for (let j = 0; j < network.length; j++) {
    const last = j === network.length - 1;
    const layer = network[j];
    const side = source.side / layer.stride;
    const depth = layer.channels;
    const dest = { pixels: new Float32Array(side * side * depth), side, depth };
    const patch = new Float32Array(source.depth * (last ? 1 : 9));
    for (let row = 0; row < side; row++) {
      const pending = pause();
      if (pending) {
        await pending;
      }
      convolveRow(row, source, dest, layer, layout, patch, last ? 'linear' : 'padded');
    }
    source = dest;
  }

  const predictions: Prediction[] = [];
  for (let j = 0; j < source.side * source.side; j++) {
    const at = j * source.depth;
    const x = (j % source.side) * 8 + 0.5 - left;
    const y = Math.floor(j / source.side) * 8 + 0.5 - top;
    if (source.pixels[at] < 0 || x < 0 || y < 0 || x >= cols || y >= rows) {
      continue;
    }
    const horizontal = coordinate(source.pixels, at + 1);
    const vertical = coordinate(source.pixels, at + 26);
    const weight = (horizontal.certainty * vertical.certainty) / (1 + Math.exp(-source.pixels[at]));
    predictions.push({ x: x / SIDE, y: y / SIDE, u: horizontal.position, v: vertical.position, weight });
  }
  return predictions;
}

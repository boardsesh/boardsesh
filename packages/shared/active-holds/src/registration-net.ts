import type { PixelImage } from './features';
import { homewallContrast } from './homewall-model';
import { contrast, layers, layouts } from './registration-model';

const SIDE = 192;
const CHANNELS = 3;
const BLOCK = 8;

type Convolution = {
  stride: number;
  channels: number;
  weights: Float32Array;
  bias: Float32Array;
};

function bytes(encoded: string) {
  const decoded = atob(encoded);
  const result = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) {
    result[i] = decoded.charCodeAt(i);
  }
  return result;
}

// Batch normalisation has already been folded into each layer. Restore the
// weights only once. One shared model has a short bias vector per board.
function expand({ stride, channels, weights, scale, bias }: (typeof layers)[number]): Convolution {
  const factors = new Float32Array(bytes(scale).buffer);
  const packed = new Int8Array(bytes(weights).buffer);
  const blockLength = (packed.length * BLOCK) / channels;
  const expanded = new Float32Array(packed.length);
  for (let i = 0; i < packed.length; i++) {
    expanded[i] = packed[i] * factors[Math.floor(i / blockLength) * BLOCK + (i % BLOCK)];
  }
  return { stride, channels, weights: expanded, bias: new Float32Array(bytes(bias).buffer) };
}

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

type Volume = { pixels: Float32Array; side: number; depth: number };

// Interleave eight outputs per input. This keeps the active accumulators
// in registers and reads each activation and its zero check once per block.
function convolveRow(
  row: number,
  source: Volume,
  dest: Volume,
  layer: Convolution,
  layout: number,
  patch: Float32Array,
  last: boolean,
) {
  const { weights, bias, stride, channels } = layer;
  const { pixels, depth, side } = source;
  const offset = bias.length > channels ? layout * channels : 0;
  let output = row * dest.side * channels;
  const radius = last ? 0 : 1;
  for (let col = 0; col < dest.side; col++) {
    let write = 0;
    for (let y = row * stride - radius; y <= row * stride + radius; y++) {
      for (let x = col * stride - radius; x <= col * stride + radius; x++) {
        if (x < 0 || y < 0 || x >= side || y >= side) {
          patch.fill(0, write, write + depth);
          write += depth;
        } else {
          let at = (y * side + x) * depth;
          for (let c = 0; c < depth; c++) {
            patch[write++] = pixels[at++];
          }
        }
      }
    }
    let kernel = 0;
    for (let block = offset; block < offset + channels; block += BLOCK) {
      let a = bias[block];
      let b = bias[block + 1];
      let c = bias[block + 2];
      let d = bias[block + 3];
      let e = bias[block + 4];
      let f = bias[block + 5];
      let g = bias[block + 6];
      let h = bias[block + 7];
      for (let i = 0; i < write; i++, kernel += BLOCK) {
        const activation = patch[i];
        if (activation === 0) {
          continue;
        }
        a += activation * weights[kernel];
        b += activation * weights[kernel + 1];
        c += activation * weights[kernel + 2];
        d += activation * weights[kernel + 3];
        e += activation * weights[kernel + 4];
        f += activation * weights[kernel + 5];
        g += activation * weights[kernel + 6];
        h += activation * weights[kernel + 7];
      }
      dest.pixels[output++] = last || a > 0 ? a : 0;
      dest.pixels[output++] = last || b > 0 ? b : 0;
      dest.pixels[output++] = last || c > 0 ? c : 0;
      dest.pixels[output++] = last || d > 0 ? d : 0;
      dest.pixels[output++] = last || e > 0 ? e : 0;
      dest.pixels[output++] = last || f > 0 ? f : 0;
      dest.pixels[output++] = last || g > 0 ? g : 0;
      dest.pixels[output++] = last || h > 0 ? h : 0;
    }
  }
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
      convolveRow(row, source, dest, layer, layout, patch, last);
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

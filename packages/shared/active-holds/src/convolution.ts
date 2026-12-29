const BLOCK = 8;

export type Convolution = {
  stride: number;
  channels: number;
  weights: Float32Array;
  bias: Float32Array;
};

export function bytes(encoded: string) {
  const decoded = atob(encoded);
  const result = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) {
    result[i] = decoded.charCodeAt(i);
  }
  return result;
}

// Batch normalisation has already been folded into each layer. Restore the
// weights only once. One shared model has a short bias vector per board.
export function expand({
  stride,
  channels,
  weights,
  scale,
  bias,
}: {
  stride: number;
  channels: number;
  weights: string;
  scale: string;
  bias: string;
}): Convolution {
  const factors = new Float32Array(bytes(scale).buffer);
  const packed = new Int8Array(bytes(weights).buffer);
  const blockLength = (packed.length * BLOCK) / channels;
  const expanded = new Float32Array(packed.length);
  for (let i = 0; i < packed.length; i++) {
    expanded[i] = packed[i] * factors[Math.floor(i / blockLength) * BLOCK + (i % BLOCK)];
  }
  return { stride, channels, weights: expanded, bias: new Float32Array(bytes(bias).buffer) };
}

export type Volume = { pixels: Float32Array; side: number; depth: number };

// Interleave eight outputs per input. This keeps the active accumulators
// in registers and reads each activation and its zero check once per block.
export function convolveRow(
  row: number,
  source: Volume,
  dest: Volume,
  layer: Convolution,
  layout: number,
  patch: Float32Array,
  mode: 'linear' | 'padded' | 'valid',
) {
  const { weights, bias, stride, channels } = layer;
  const { pixels, depth, side } = source;
  const offset = bias.length > channels ? layout * channels : 0;
  let output = row * dest.side * channels;
  // A 1x1 head has no activation. Alignment pads its 3x3 windows,
  // while patch classification only visits complete windows.
  const last = mode === 'linear';
  const first = mode === 'padded' ? -1 : 0;
  const end = last ? 0 : first + 2;
  for (let col = 0; col < dest.side; col++) {
    let write = 0;
    for (let y = row * stride + first; y <= row * stride + end; y++) {
      for (let x = col * stride + first; x <= col * stride + end; x++) {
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

export async function expandLayers(
  encoded: readonly Parameters<typeof expand>[0][],
  pause: () => Promise<void> | null,
) {
  const result: Convolution[] = [];
  for (const layer of encoded) {
    const pending = pause();
    if (pending) {
      await pending;
    }
    result.push(expand(layer));
  }
  return result;
}

/** Apply the padded 3×3 layers and linear 1×1 head, yielding between rows. */
export async function runLayers(
  input: Volume,
  model: readonly Convolution[],
  layout: number,
  pause: () => Promise<void> | null,
) {
  let source = input;
  for (let j = 0; j < model.length; j++) {
    const last = j === model.length - 1;
    const layer = model[j];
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
  return source;
}

import { convolveRow, expand, type Convolution, type Volume } from './convolution';
import type { Cell } from './grid';
import type { PixelImage } from './features';
import { lightModel, footModel, peakModel } from './patch-model';

const SIDE = 15;
type Model = typeof lightModel;
const kernels = new Map<Model, Convolution[]>();

function volume(side: number, depth: number): Volume {
  return { side, depth, pixels: new Float32Array(side * side * depth) };
}

// Bilinear sampling at fractional positions keeps a one-pixel LED visible
// even when its projected centre is between pixels. Repeat at the border.
function sample({ width, height, data }: PixelImage, rgb: Float32Array, x: number, y: number, step: number) {
  let write = 0;
  for (let row = -7; row <= 7; row++) {
    const fy = Math.max(0, Math.min(height - 1, y + row * step));
    const top = Math.floor(fy);
    const dy = fy - top;
    const bottom = Math.min(height - 1, top + 1);
    for (let col = -7; col <= 7; col++) {
      const fx = Math.max(0, Math.min(width - 1, x + col * step));
      const left = Math.floor(fx);
      const dx = fx - left;
      const right = Math.min(width - 1, left + 1);
      const tl = (top * width + left) * 4;
      const tr = (top * width + right) * 4;
      const bl = (bottom * width + left) * 4;
      const br = (bottom * width + right) * 4;
      const a = (1 - dy) * (1 - dx) * data[tl + 3];
      const b = (1 - dy) * dx * data[tr + 3];
      const c = dy * (1 - dx) * data[bl + 3];
      const d = dy * dx * data[br + 3];
      for (let channel = 0; channel < 3; channel++) {
        const intensity =
          (a * data[tl + channel] + b * data[tr + channel] + c * data[bl + channel] + d * data[br + channel]) / 255;
        rgb[write++] = (intensity - 112) / 64;
      }
    }
  }
}

const models = { glow: lightModel, point: lightModel, foot: footModel, peak: peakModel };

/** Reuse one frame's working buffers for every shortlisted hold. */
export function patchPredictor(image: PixelImage, layout: number, kind: keyof typeof models) {
  const model = models[kind];
  let layers = kernels.get(model);
  if (!layers) {
    layers = model.layers.map(expand);
    kernels.set(model, layers);
  }
  const input = volume(SIDE, 3);
  let source = input;
  const steps = layers.map((layer) => {
    const from = source;
    const to = volume((from.side - 1) / 2, layer.channels);
    const patch = new Float32Array(9 * from.depth);
    source = to;
    return () => {
      for (let row = 0; row < to.side; row++) {
        convolveRow(row, from, to, layer, layout, patch, 'valid');
      }
    };
  });
  const scale = kind === 'peak' ? null : { foot: 0.63, glow: 0.74, point: 0.44 }[kind] / 7;
  return ({ x, y, spacing }: Pick<Cell, 'x' | 'y' | 'spacing'>) => {
    // The peak crop always includes its brightest pixel, even at a large pitch.
    const step = scale === null ? Math.max(1, Math.min(2.25, spacing / 38)) : spacing * scale;
    sample(image, input.pixels, x, y, step);
    for (const apply of steps) {
      apply();
    }
    let sum = model.bias;
    for (let channel = 0; channel < source.depth; channel++) {
      sum += source.pixels[channel] * model.weights[channel];
    }
    return sum;
  };
}

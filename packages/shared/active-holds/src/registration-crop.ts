import type { PixelImage } from './features';
import type { Prediction } from './registration-net';

// Draw the square straight into the network input size. Average
// nine samples in each output pixel, using black for any missing border.
function sampleIndices(centre: number, length: number, side: number, zoom: number) {
  const indices = new Int32Array(3 * side);
  for (let i = 0; i < indices.length; i++) {
    const offset = ((i + 0.5) / indices.length - 0.5) / zoom;
    indices[i] = Math.floor((centre + offset) * length);
  }
  return indices;
}

/** Focus on a distant board or leave space around an off-centre close-up.
 * Keep the original frame for all physical checks. */
export async function boardCrop(
  { data, width, height }: PixelImage,
  votes: readonly Prediction[],
  side: number,
  pause: () => Promise<void> | null,
  view: 'closer' | 'wider' = 'closer',
) {
  // The stride-eight predictor has 24 × 24 cells. A closer view helps
  // little if the board already covers more than a third of them.
  if (view === 'closer' ? votes.length < 10 || votes.length > 192 : votes.length < 24) {
    return null;
  }
  const zoom = view === 'closer' ? 1.43 : 0.8;
  let mass = 0;
  let horizontal = 0;
  let vertical = 0;
  for (const { x, y, weight } of votes) {
    // Limit the pull of one sharply recognised hold near the edge.
    const capped = Math.min(0.16, weight);
    mass += capped;
    horizontal += x * capped;
    vertical += y * capped;
  }
  if (!(mass > 0)) {
    return null;
  }
  const centreX = horizontal / mass;
  const centreY = vertical / mass;
  const length = Math.max(width, height);
  const columns = sampleIndices(centreX, length, side, zoom);
  const rows = sampleIndices(centreY, length, side, zoom);
  const pixels = new Uint8ClampedArray(side * side * 4);
  let out = 0;
  for (let row = 0; row < side; row++) {
    const pending = pause();
    if (pending) {
      await pending;
    }
    for (let col = 0; col < side; col++) {
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let j = row * 3; j < row * 3 + 3; j++) {
        const y = rows[j];
        if (y < 0 || y >= height) {
          continue;
        }
        for (let i = col * 3; i < col * 3 + 3; i++) {
          const x = columns[i];
          if (x >= 0 && x < width) {
            const at = (y * width + x) * 4;
            red += data[at];
            green += data[at + 1];
            blue += data[at + 2];
          }
        }
      }
      pixels[out++] = red / 9;
      pixels[out++] = green / 9;
      pixels[out++] = blue / 9;
      pixels[out++] = 255;
    }
  }
  return {
    image: { width: side, height: side, data: pixels },
    // Both axes are in units of the original frame's longer side.
    originalPositions(predictions: readonly Prediction[]): Prediction[] {
      const positions: Prediction[] = [];
      for (const vote of predictions) {
        const x = centreX + (vote.x - 0.5) / zoom;
        const y = centreY + (vote.y - 0.5) / zoom;
        if (x >= 0 && x * length < width && y >= 0 && y * length < height) {
          positions.push({ ...vote, x, y });
        }
      }
      return positions;
    },
  };
}

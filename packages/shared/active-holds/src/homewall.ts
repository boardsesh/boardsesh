import type { Homography } from '@boardsesh/spray-wall-geometry';
import type { PixelImage } from './features';
import type { refinePlane } from './refine-plane';

type Fit = Awaited<ReturnType<typeof refinePlane>>;

// On pale plywood the spaces between holds can be brighter than the holds.
// Prefer the standard fit unless the second filter has a distinct peak of
// its own. A near tie with a neighbouring row is unsafe even as a suggestion.
export function chooseHomewallFit(standard: Fit, alternate: Fit) {
  const usable = standard.spread && standard.evidence >= 3 && standard.margin >= 0.04;
  if (
    alternate.spread &&
    alternate.evidence >= 6 &&
    alternate.support >= alternate.total * 0.7 &&
    alternate.margin >= 0.08 &&
    (!usable || alternate.margin >= standard.margin + 0.1)
  ) {
    return alternate;
  }
  return usable ? standard : null;
}

// The centre of a bolt hole tends to be darker than both sides of it.
// Check opposite pairs so an edge or a flat shadow gets little credit.
function hasBolt(patch: Float32Array) {
  for (let row = 2; row <= 6; row++) {
    for (let column = 2; column <= 6; column++) {
      const at = row * 9 + column;
      // One very bright pair (e.g. glare) cannot confirm the centre alone.
      const limit = patch[at] + 64;
      const across = Math.min(patch[at - 2], patch[at + 2], limit);
      const down = Math.min(patch[at - 18], patch[at + 18], limit);
      const diagonal = Math.min(patch[at - 10], patch[at + 10], limit);
      const reverse = Math.min(patch[at - 8], patch[at + 8], limit);
      // A narrow shadow or seam stays dark along at least one direction.
      if (
        Math.min(across, down, diagonal, reverse) > patch[at] + 6 &&
        (across + down + diagonal + reverse) / 4 - patch[at] > 18
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Independent of which LEDs are lit. Sample a four-inch square around
 * installed positions on the main panel, in half-inch steps. */
export function confirmsHomewallBolts(image: PixelImage, fit: Homography, installed: readonly [number, number][]) {
  const { width, height, data } = image;
  const scale = Math.max(width, height);
  const patch = new Float32Array(81);
  function boltAt(u: number, v: number) {
    let at = 0;
    for (let row = -4; row <= 4; row++) {
      const y = v + row / 288;
      for (let column = -4; column <= 4; column++) {
        const x = u + column / 288;
        const gain = scale / (fit[6] * x + fit[7] * y + fit[8]);
        const col = Math.floor((fit[0] * x + fit[1] * y + fit[2]) * gain);
        const line = Math.floor((fit[3] * x + fit[4] * y + fit[5]) * gain);
        if (!(col >= 0 && line >= 0 && col < width && line < height)) {
          return null;
        }
        const pixel = (line * width + col) * 4;
        patch[at++] = (data[pixel] + 2 * data[pixel + 1] + data[pixel + 2]) / 4;
      }
    }
    return hasBolt(patch);
  }

  let visible = 0;
  let holes = 0;
  let between = 0;
  const stride = Math.max(1, Math.ceil(installed.length / 128));
  for (let index = 0; index < installed.length; index += stride) {
    const [u, v] = installed[index];
    if (u < 0 || u > 1 || v < 0 || v > 1) {
      continue;
    }
    // Two inches along each axis lands between neighbouring Homewall
    // positions. Noisy textures produce dark spots at both locations.
    const centre = boltAt(u, v);
    const offset = boltAt(u + 2 / 144, v + 2 / 144);
    if (centre === null || offset === null) {
      continue;
    }
    visible++;
    holes += Number(centre);
    between += Number(offset);
  }
  return visible >= 36 && holes >= visible * 0.85 && holes - between >= visible * 0.2;
}

import { boardLighting, detectProjected, type PixelImage } from '@boardsesh/active-holds';
import { isLinedUp, spotsInFrame, spotsOf, type LineUp } from './board-line-up';
import type { LitHoldTarget } from './lit-targets';

/** The drawing, taps and detector use one projection, even with cropped, off-centre reference holds. */
export function scanLineUp(image: PixelImage, target: LitHoldTarget, lineUp: LineUp) {
  if (!isLinedUp(lineUp)) {
    throw new Error('The board needs four corners.');
  }
  // Sparse MoonBoard kits still have a full grid of LED holes. Measure spacing before excluding empty cells.
  const holdTargets = target.rows === null ? target.geometry.holdTargets : target.lattice;
  const spots = spotsInFrame(lineUp, spotsOf(holdTargets));
  const positions = holdTargets.flatMap(({ id }, index) => {
    const at = index * 3;
    // Both axes are in units of one frame width. A zero radius means a point behind the camera.
    return spots[at + 2] > 0 ? [{ holdId: id, x: spots[at] * image.width, y: spots[at + 1] * image.width }] : [];
  });
  const cells = detectProjected(image, positions, boardLighting(target.board.config.boardName));
  return target.rows === null ? cells : cells.filter(({ holdId }) => target.allowedIds.has(holdId));
}

import { boardLighting, detectProjected, type PixelImage } from '@boardsesh/active-holds';
import { MOONBOARD_GRID } from '@boardsesh/board-config';
import { isLinedUp, spotsInFrame, spotsOf, type LineUp } from './board-line-up';
import type { LitHoldTarget } from './lit-targets';

/** Project a step in each direction, including past the outer edge, just as in projectGrid.
 * Even a small increase in pitch can include a reflection next to a single LED. */
function moonSpacing(target: Extract<LitHoldTarget, { rows: number }>, lineUp: LineUp, width: number) {
  // The complete lattice runs from A1 across each row, including empty slots on a Mini.
  const {
    lattice,
    geometry: { holdTargets },
  } = target;
  const dx = lattice[1].cx - lattice[0].cx;
  const dy = lattice[MOONBOARD_GRID.numColumns].cy - lattice[0].cy;
  const neighbours = holdTargets.flatMap(({ cx, cy }) => [
    cx - dx,
    cy,
    1,
    cx + dx,
    cy,
    1,
    cx,
    cy - dy,
    1,
    cx,
    cy + dy,
    1,
  ]);
  const points = spotsInFrame(lineUp, neighbours);
  return (index: number, x: number, y: number) => {
    let pitch = Infinity;
    const start = index * 4 * 3;
    for (let at = start; at < start + 12; at += 3) {
      if (points[at + 2] > 0) {
        pitch = Math.min(pitch, Math.hypot(points[at] - x, points[at + 1] - y));
      }
    }
    return pitch * width;
  };
}

/** The drawing, taps and detector use one projection, even with cropped, off-centre reference holds. */
export function scanLineUp(image: PixelImage, target: LitHoldTarget, lineUp: LineUp) {
  if (!isLinedUp(lineUp)) {
    throw new Error('The board needs four corners.');
  }
  const { holdTargets } = target.geometry;
  const spots = spotsInFrame(lineUp, spotsOf(holdTargets));
  const spacing = target.rows === null ? undefined : moonSpacing(target, lineUp, image.width);
  const positions = holdTargets.flatMap(({ id }, index) => {
    const at = index * 3;
    if (!(spots[at + 2] > 0)) {
      return [];
    }
    // Both axes are in units of one frame width.
    const x = spots[at];
    const y = spots[at + 1];
    return [{ holdId: id, x: x * image.width, y: y * image.width, spacing: spacing?.(index, x, y) }];
  });
  const { boardName, layoutId } = target.board.config;
  return detectProjected(image, positions, boardLighting(boardName), `${boardName}-${layoutId}`);
}

import { automaticHolds, projectHolds, type Point } from '@boardsesh/active-holds';
import { cornerHolds } from '../corner-holds';
import type { LitHoldTarget } from '../lit-holds';
import { scanLineUp } from '../scan-line-up';

export function anchorsFor(target: LitHoldTarget) {
  const {
    geometry,
    board: {
      config: { boardName, layoutId },
    },
  } = target;
  const board = cornerHolds(geometry, boardName, layoutId).choices.map(([first]) => first);
  const references = board.map(([x, y]) => geometry.holdTargets.find(({ cx, cy }) => cx === x && cy === y)!.id);
  return { board, references };
}

// Render three emitters directly at the catalogue coordinates. Feed their
// measured IDs (never the fixture IDs) into the real SQLite hold search.
export function readTestLights(target: LitHoldTarget, ids: number[]) {
  const side = 820;
  const frame = { width: side, height: side, data: new Uint8ClampedArray(side * side * 4) };
  for (let i = 0; i < frame.data.length; i += 4) {
    frame.data[i] = frame.data[i + 1] = frame.data[i + 2] = 95;
    frame.data[i + 3] = 255;
  }
  function light([x, y]: Point, glow = false, faceRadius = 0) {
    const centre = 4 * (side * Math.round(y) + Math.round(x));
    if (!glow) {
      frame.data.set([255, 255, 255, 255], centre);
      return;
    }
    const radius = Math.max(4, Math.ceil(faceRadius));
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const distance = Math.hypot(dx, dy);
        if (faceRadius ? distance <= faceRadius : Math.abs(distance - 3) < 1) {
          if (
            Math.round(x) + dx < 0 ||
            Math.round(x) + dx >= side ||
            Math.round(y) + dy < 0 ||
            Math.round(y) + dy >= side
          ) {
            continue;
          }
          frame.data.set([20, 245, 255, 255], centre + 4 * (dy * side + dx));
        }
      }
    }
  }
  const map = target.geometry;
  function point(id: number): Point {
    const { cx, cy } = map.holdTargets.find((hold) => hold.id === id)!;
    return [10 + (800 * cx) / map.boardWidth, 10 + (800 * cy) / map.boardHeight];
  }
  const { board, references: refs } = anchorsFor(target);
  const boardName = target.board.config.boardName;
  const projection = boardName === 'soill' ? projectHolds(side, side, refs.map(point), map, refs) : null;
  for (const id of ids) {
    const faceRadius = projection ? projection.find((cell) => cell.holdId === id)!.spacing * 0.35 : 0;
    light(point(id), boardName === 'kilter' || boardName === 'soill', faceRadius);
  }
  const lineUp = {
    board,
    frame: refs.map((id): Point => {
      const [x, y] = point(id);
      return [x / side, y / side];
    }),
  };
  return automaticHolds(scanLineUp(frame, target, lineUp));
}

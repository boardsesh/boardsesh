import {
  homographyFromAnchors,
  invert,
  isSolvableAnchorQuad,
  mapPoint,
  multiply,
  quadDoubleArea,
} from '@boardsesh/spray-wall-geometry';
import type { Cell, Point } from './grid';

type Placement = { id: number; cx: number; cy: number };

/** Same board-space centres and placement IDs used in the hold filter. */
export type HoldMap = {
  boardWidth: number;
  boardHeight: number;
  holdTargets: readonly Placement[];
};

export function referenceHolds(map: HoldMap): number[] {
  const { boardWidth, boardHeight, holdTargets } = map;
  if (!holdTargets.length) {
    return [];
  }
  const nearest = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ].map(([x, y]) => {
    const distance = ({ cx, cy }: Placement) => (cx / boardWidth - x) ** 2 + (cy / boardHeight - y) ** 2;
    return holdTargets.reduce((best, hold) => (distance(hold) < distance(best) ? hold : best));
  });
  // A sparse wall can have the same hold closest to two corners. In that
  // case the climber chooses their own references or uses the map directly.
  const quad = nearest.map(({ cx, cy }): Point => [cx, cy]);
  return isSolvableAnchorQuad(quad) && quadDoubleArea(quad) > 0 ? nearest.map(({ id }) => id) : [];
}

const square = { width: 1, height: 1 };

// Use the first tap as origin on each surface. A photographed vanishing line
// can pass through the image origin, but never through one of the four holds.
function relativeTransform(anchors: Point[]) {
  if (!isSolvableAnchorQuad(anchors) || quadDoubleArea(anchors) <= 0) {
    throw new Error('Choose four distinct holds clockwise, starting at the top left.');
  }
  const [x0, y0] = anchors[0];
  return homographyFromAnchors(
    anchors.map(([x, y]) => [x - x0, y - y0]),
    square,
  );
}

function setLocalSpacing(cells: Cell[]) {
  // The spatial order bounds the search on dense boards. A small footprint
  // near the top of a steep wall should not steal a neighbouring LED.
  const byX = [...cells].sort((left, right) => left.x - right.x);
  for (let i = 0; i < byX.length; i++) {
    const cell = byX[i];
    for (let j = i + 1; j < byX.length; j++) {
      const other = byX[j];
      const dx = other.x - cell.x;
      if (dx >= cell.spacing && dx >= other.spacing) {
        // A later point can have a larger radius. Only stop once it can't
        // be inside the largest window we would sample.
        if (dx >= 160) {
          break;
        }
        continue;
      }
      const distance = Math.hypot(dx, other.y - cell.y);
      cell.spacing = Math.min(cell.spacing, distance);
      other.spacing = Math.min(other.spacing, distance);
    }
  }
}

/** Join two arbitrary sets of four corresponding holds through a unit square.
 * No rectangular lattice, placement numbering scheme, or board size is assumed. */
export function projectHolds(
  width: number,
  height: number,
  anchors: Point[],
  map: HoldMap,
  references = referenceHolds(map),
): Cell[] {
  if (
    !(width > 0 && height > 0 && map.boardWidth > 0 && map.boardHeight > 0) ||
    anchors.some(([x, y]) => x < 0 || y < 0 || x >= width || y >= height)
  ) {
    throw new Error('Keep the four taps in the frame.');
  }
  const placements = new Map(map.holdTargets.map((hold) => [hold.id, hold]));
  if (placements.size !== map.holdTargets.length) {
    throw new Error('Duplicate placement ID.');
  }
  const source = references.map((id): Point => {
    const hold = placements.get(id);
    if (!hold) {
      throw new Error('Missing reference hold.');
    }
    return [hold.cx, hold.cy];
  });
  const toSquare = relativeTransform(source);
  const toPhoto = invert(relativeTransform(anchors));
  // A valid placement can be on the horizon of the intermediate square
  // when the four reference holds form a trapezoid. Divide only once.
  const projection = multiply(toPhoto, toSquare);
  const cells: Cell[] = [];
  for (const { id, cx, cy } of placements.values()) {
    const dx = cx - source[0][0];
    const dy = cy - source[0][1];
    // Reject extrapolation past infinity outside a cropped calibration.
    if (projection[6] * dx + projection[7] * dy + projection[8] <= 0) {
      continue;
    }
    const [photoX, photoY] = mapPoint(projection, dx, dy);
    const x = photoX + anchors[0][0];
    const y = photoY + anchors[0][1];
    if (!(x >= -1e-7 && y >= -1e-7 && x < width && y < height)) {
      continue;
    }
    cells.push({ holdId: id, name: '#' + id, x: Math.max(0, x), y: Math.max(0, y), spacing: 160 });
  }
  return visibleCells(cells);
}

/** Space the sampling windows in the photograph, also for a grid the editor already projected. */
export function visibleCells(cells: Cell[]) {
  setLocalSpacing(cells);
  const visible = cells.filter((cell) => cell.spacing >= 5);
  if (!visible.length) {
    throw new Error('Use a closer view of the holds.');
  }
  return visible;
}

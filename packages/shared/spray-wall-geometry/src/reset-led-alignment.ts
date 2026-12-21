import { originalPosition } from './hold-led-mapping';
import { mapPoint, multiply } from './homography';
import { readTnutLayout, wallFrame, type TnutCorners, type TnutLayout, type TnutPoint } from './tnut-layout';

type Project = (point: TnutPoint) => TnutPoint;
const key = (point: TnutPoint) => `${point.x.toFixed(8)}:${point.y.toFixed(8)}`;

function resetProjection(layout: TnutLayout, corners: TnutCorners): Project | null {
  const { rows, columns, corners: previous } = layout;
  if (rows > 1 && columns > 1) {
    const from = wallFrame({ corners: previous });
    const to = wallFrame({ corners });
    if (!from || !to) {
      return null;
    }
    // A strip endpoint can project to infinity in the intermediate frame
    // even when its final position is finite. Divide only after composing.
    const transform = multiply(to.toWall, from.toUnit);
    return (point) => {
      const [x, y] = mapPoint(transform, point.x, point.y);
      return { x, y };
    };
  }

  // Hidden corners are arbitrary for a single row/column. Rotate and scale
  // around the first visible marker, or just translate a single mounting nut.
  const start = previous.topLeft;
  const end = rows === 1 ? 'topRight' : 'bottomLeft';
  const dx = previous[end].x - start.x;
  const dy = previous[end].y - start.y;
  const nextX = corners[end].x - corners.topLeft.x;
  const nextY = corners[end].y - corners.topLeft.y;
  const lengthSquared = dx * dx + dy * dy;
  const single = rows === 1 && columns === 1;
  const along = single ? 1 : (dx * nextX + dy * nextY) / lengthSquared;
  const across = single ? 0 : (dx * nextY - dy * nextX) / lengthSquared;
  return ({ x, y }) => ({
    x: corners.topLeft.x + along * (x - start.x) - across * (y - start.y),
    y: corners.topLeft.y + across * (x - start.x) + along * (y - start.y),
  });
}

/** Reposition an unchanged installation on a reset photo without regenerating
 * the grid, LED identities or cable. The editor supplies the old corners even
 * when the current draft already contains the new ones. */
export function realignResetLedLayout(layout: TnutLayout, corners: TnutCorners): TnutLayout | null {
  const project = resetProjection(layout, corners);
  if (!project) {
    return null;
  }
  // Strips reach the photo edge. A tighter crop can put their ends outside
  // it. Keep those indices on the boundary, never drop or renumber them.
  // Match the precision of hole keys and LED IDs. Extra digits repeated
  // across origins, pairs and nut links can exceed the layout upload limit.
  const clamp = (coordinate: number) => Number(Math.min(1, Math.max(0, coordinate)).toFixed(8));
  const move = (point: TnutPoint): TnutPoint => {
    const { x, y } = project(point);
    return { x: clamp(x), y: clamp(y) };
  };
  const holes = layout.holes.map(move);
  if (new Set(holes.map(key)).size < new Set(layout.holes.map(key)).size) {
    return null;
  }
  return readTnutLayout({
    ...layout,
    corners,
    holes,
    tnutLeds: layout.tnutLeds?.map((link) => ({ ...link, hole: move(link.hole) })),
    ledPositions: layout.ledPositions?.map((led) => ({
      ...led,
      ...move(led),
      // Generated IDs encode the old slot. Keep the ID for the wire, but
      // resolve automatic lower/upper associations in the new frame.
      ...(led.origin || led.id.startsWith('led-') ? { origin: move(originalPosition(led)) } : {}),
      ...(led.hole ? { hole: move(led.hole) } : {}),
      ...(led.aboveHole ? { aboveHole: move(led.aboveHole) } : {}),
    })),
    ledStripes: layout.ledStripes && {
      ...layout.ledStripes,
      stripes: layout.ledStripes.stripes.map((stripe) => ({
        ...stripe,
        start: move(stripe.start),
        end: move(stripe.end),
      })),
    },
  });
}

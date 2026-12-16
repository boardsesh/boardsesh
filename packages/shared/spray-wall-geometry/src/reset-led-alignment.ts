import { buildSprayLedMapping, originalPosition } from './hold-led-mapping';
import { mapPoint } from './homography';
import { wallFrame } from './led-layout';
import { readTnutLayout, type TnutCorners, type TnutLayout, type TnutPoint } from './tnut-layout';

type Project = (point: TnutPoint) => TnutPoint;

function resetProjection(layout: TnutLayout, corners: TnutCorners): Project | null {
  const { rows, columns, corners: previous } = layout;
  if (rows > 1 && columns > 1) {
    const from = wallFrame({ corners: previous });
    const to = wallFrame({ corners });
    if (!from || !to) {
      return null;
    }
    return (point) => {
      const [column, row] = mapPoint(from.toUnit, point.x, point.y);
      const [x, y] = mapPoint(to.toWall, column, row);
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

/** A one-axis projection does not preserve the hidden corners' perspective.
 * Refuse it if that would change which physical LEDs serve a mounting nut.
 * Vertical roles use grid coordinates, so this comparison needs no photo size. */
function sameVerticalRoles(before: TnutLayout, after: TnutLayout): boolean {
  const roles = (layout: TnutLayout) =>
    buildSprayLedMapping(layout, { width: 1, height: 1 }, []).holes.map(({ ledIds, aboveLedIds }) => [
      [...ledIds].sort(),
      [...aboveLedIds].sort(),
    ]);
  return JSON.stringify(roles(before)) === JSON.stringify(roles(after));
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
  const clamp = (coordinate: number) => Math.min(1, Math.max(0, coordinate));
  const move = (point: TnutPoint): TnutPoint => {
    const { x, y } = project(point);
    return { x: clamp(x), y: clamp(y) };
  };
  const holes = layout.holes.map(move);
  const key = (point: TnutPoint) => `${point.x.toFixed(8)}:${point.y.toFixed(8)}`;
  if (new Set(holes.map(key)).size < new Set(layout.holes.map(key)).size) {
    return null;
  }
  const aligned = readTnutLayout({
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
  if (
    aligned &&
    (layout.rows === 1 || layout.columns === 1) &&
    (layout.ledPlacement === 'below' || layout.ledPlacement === 'alternating') &&
    !sameVerticalRoles(layout, aligned)
  ) {
    return null;
  }
  return aligned;
}

import { type SQL, sql } from 'drizzle-orm';
import { getMoonBoardGeometryByLayoutId } from '@boardsesh/board-config';

/**
 * A MoonBoard placement's position in zone-box coordinates, as SQL over its
 * `hole_id` (the 1-based cell id on the universal 11-column grid).
 *
 * MoonBoard has no `board_holes.x/y` worth reading, so the zone filter projects
 * the cell the same way the client does when it draws the box: the hold's
 * board-art pixel from `getGridPosition` run back through `svgToGrid` over the
 * edges `getMoonBoardDetails` reports (0..numColumns, 0..rowTop). Both reduce to
 *
 *   x = leftMargin * numColumns + (column + 0.5) * (1 - leftMargin - rightMargin)
 *   y = rowTop * (1 - topMargin) - (rowTop - row + 0.5) * (rowTop / numRows) * (1 - topMargin - bottomMargin)
 *
 * `moonboard-zone-coordinates.test.ts` evaluates this SQL for every cell and
 * checks it against that client projection, so a calibration change in
 * `@boardsesh/board-config` moves both sides together.
 */
export function moonBoardZoneCoordinates(layoutId: number, placementHoleId: SQL): { x: SQL; y: SQL } {
  const geometry = getMoonBoardGeometryByLayoutId(layoutId);
  const { leftMargin, rightMargin, topMargin, bottomMargin } = geometry.calibration;
  const horizontalOrigin = leftMargin * geometry.numColumns;
  const horizontalScale = 1 - leftMargin - rightMargin;
  const verticalOrigin = geometry.rowTop * (1 - topMargin);
  const verticalScale = (geometry.rowTop / geometry.numRows) * (1 - topMargin - bottomMargin);
  const cellIndex = sql`(${placementHoleId} - 1)`;
  const row = sql`(FLOOR(${cellIndex} / ${geometry.numColumns}) + 1)`;

  return {
    x: sql`${horizontalOrigin} + (MOD(${cellIndex}, ${geometry.numColumns}) + 0.5) * ${horizontalScale}`,
    y: sql`${verticalOrigin} - (${geometry.rowTop} - ${row} + 0.5) * ${verticalScale}`,
  };
}

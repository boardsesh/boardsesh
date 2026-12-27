import { STRIP_GUTTER } from './EditStrip';

type Measured = { x: number; width: number };

/** How far from the left the small steps go, to stand under their handle and still inside the `room` there is. */
export function nudgeLeft(share: number, strip: Measured, room: number, width: number): number {
  const handle = strip.x + STRIP_GUTTER + share * (strip.width - 2 * STRIP_GUTTER);
  return Math.max(0, Math.min(room - width, handle - width / 2));
}

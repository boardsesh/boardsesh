import type { WallControlModel } from './wall-control';

/**
 * The player's board sheet's status line (spec B3): what the wall button says
 * about the climb on screen, in full at any text size, since the button's own
 * label is capped at 1.2x and Android has no Large Content Viewer.
 *
 * - `preview` — a preview, not on the wall (Put on board).
 * - `on_wall` — this phone's link has the climb on screen lit.
 * - `window` — Put on board's timed drive, with its time left.
 * - `driving` — an open-ended drive.
 * - null — anything else (no link, a crewmate's board, a wall with no lights).
 */
export type BoardSheetStatus = 'preview' | 'on_wall' | 'window' | 'driving';

export function resolveBoardSheetStatus(
  model: Pick<WallControlModel, 'state' | 'holder' | 'lightWindow' | 'driving'>,
): BoardSheetStatus | null {
  if (model.state === 'lit' && model.holder === 'self') {
    if (model.lightWindow) {
      return 'window';
    }
    return model.driving ? 'driving' : 'on_wall';
  }
  if (model.state === 'put_on_wall' && model.holder !== 'crew') {
    return 'preview';
  }
  return null;
}

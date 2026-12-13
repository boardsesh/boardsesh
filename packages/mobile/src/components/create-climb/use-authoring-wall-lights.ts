import type { BoardName } from '@boardsesh/shared-schema';
import { useSprayWallLedsEnabled } from '../../lib/spray/use-spray-wall-leds-enabled';
import { offersBoardLightbulb } from './spray-climb-rules';
import type { AuthoringWallControl } from './use-authoring-wall-control';

/**
 * A wall with lights is in reach of the editor: Bluetooth is there and the
 * board has lights to connect to (a spray wall only once its LEDs are set up,
 * #5960). Without it the wall button only makes the climb the current one.
 */
export function useAuthoringWallLights(
  board: { boardName: BoardName; layoutId: number },
  control: Pick<AuthoringWallControl, 'available'>,
): boolean {
  const sprayLedsEnabled = useSprayWallLedsEnabled(board.boardName, board.layoutId);
  return control.available && offersBoardLightbulb(board.boardName, sprayLedsEnabled);
}

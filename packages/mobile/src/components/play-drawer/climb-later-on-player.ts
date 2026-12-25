// Where the climb player offers Climb later (#6002). Pure, so every state of the
// wall button is table-tested. `resolveActionBarLayout` places what this returns.
import type { WallControlState } from './wall-control';

/**
 * - `besideWall`: a round bookmark after the wall button.
 * - `alone`: a full-width button, in the row the wall button would have had.
 */
export type ClimbLaterPlace = 'besideWall' | 'alone' | null;

export type ClimbLaterOffer = {
  /** The list is loaded and can be written to, so the climber's own button and ⋯'s row work. */
  isReady: boolean;
  /** Where the player shows it on its own accord. Null: only the climber's own button, or ⋯. */
  place: ClimbLaterPlace;
};

export const NO_CLIMB_LATER: ClimbLaterOffer = Object.freeze({ isReady: false, place: null });

/**
 * What the wall button says when the climber is away from a wall they could light,
 * which is when a climb is worth keeping for later. Left out on purpose:
 * `on_wall_unlinked` and `crew`: the climb on screen is already up, or already the crew's.
 */
const AWAY_FROM_THE_WALL: ReadonlySet<WallControlState> = new Set([
  'connect',
  'put_on_wall',
  'switch_board',
  'move_to_board',
]);

export function resolveClimbLaterOffer({
  isReady,
  isBoardConnected,
  isConnecting,
  wallState,
  hasBoard,
  hasBluetooth,
  boardHasLights,
}: {
  /** Signed in, with the list loaded, on a server that has it. */
  isReady: boolean;
  /** This phone holds a board. */
  isBoardConnected: boolean;
  /**
   * A connect is on its way. The bookmark leaves now, while the wall button that
   * widens over its place ignores presses. Leaving when the link lands would put
   * Disconnect under a thumb on its way to the bookmark.
   */
  isConnecting: boolean;
  wallState: WallControlState;
  /** The climber has picked a board. */
  hasBoard: boolean;
  hasBluetooth: boolean;
  /**
   * Something on the climb's board lights up. On a spray wall and a board without
   * lights ⋯ has it: they never connect, so the button would never go away.
   */
  boardHasLights: boolean;
}): ClimbLaterOffer {
  if (!isReady) {
    return NO_CLIMB_LATER;
  }
  const resolvePlace = (): ClimbLaterPlace => {
    if (isBoardConnected || !boardHasLights) {
      return null;
    }
    if (AWAY_FROM_THE_WALL.has(wallState)) {
      return isConnecting ? null : 'besideWall';
    }
    // The wall button has nothing to say and never will here.
    return wallState === null && !(hasBoard && hasBluetooth) ? 'alone' : null;
  };
  return { isReady: true, place: resolvePlace() };
}

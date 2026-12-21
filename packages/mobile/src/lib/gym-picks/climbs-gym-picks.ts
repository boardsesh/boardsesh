// Which gym picks the Climbs list draws in its "New here?" shelf (epic #8915),
// and in what order. Pure, so every case is a row in the tests.

import type { GymPickRow } from '@boardsesh/graphql/operations';

const NO_PICKS: readonly GymPickRow[] = [];

/**
 * The picks a climber new to the gym gets, the bound board's first, then the
 * gym's other boards, each group in the gym's order.
 *
 * Staff receive every pick, including ones hidden from climbers and ones meant
 * only for newer climbers; on Climbs they see what they would see as a climber,
 * so both flags must hold. A tap on another board's pick switches boards.
 */
export function climbsGymPicks(picks: readonly GymPickRow[], boardUuid: string | null): readonly GymPickRow[] {
  const shown = picks.filter((pick) => pick.shownToViewer && pick.isVisibleToClimbers);
  if (shown.length === 0) {
    return NO_PICKS;
  }
  const onThisBoard = shown.filter((pick) => pick.board.uuid === boardUuid);
  const elsewhere = shown.filter((pick) => pick.board.uuid !== boardUuid);
  return [...onThisBoard, ...elsewhere];
}

export type ClimbsGymPicksShelfInput = {
  /** Off while the `gym-picks-kill` switch is on. */
  enabled: boolean;
  /** The bound board's gym, or null for a board that belongs to no gym. */
  gymUuid: string | null;
  /** The read has answered, so the shelf never draws before it knows. */
  loaded: boolean;
  /** This climber hid "New here?" for this gym, here or on the gym page. */
  dismissed: boolean;
  /** `climbsGymPicks` for this board. */
  pickCount: number;
};

/** Whether Climbs shows the shelf. While it does, the first-connect card and the reveal tip wait. */
export function shouldShowClimbsGymPicks({
  enabled,
  gymUuid,
  loaded,
  dismissed,
  pickCount,
}: ClimbsGymPicksShelfInput): boolean {
  return enabled && gymUuid !== null && loaded && !dismissed && pickCount > 0;
}

// Which angle a preview of a climb on another board is drawn at.
//
// A list can hold climbs set or logged at different angles on one board. Opened
// while the climber's own board is another one, the player shows them on an
// override board, and that override only has room for one angle: the tapped
// climb's. `BoardConfig.angleFollowsClimb` says the angle is nobody's choice, so
// every climb of the list is drawn, graded and ticked at its own. Picking an
// angle in the angle sheet ends that: the picked angle then holds for the
// swipes after it, as an angle picked on any board does.
//
// Only a preview that can't go up on a wall from here may follow
// (`previewOnlyLooks`). One that can keeps the angle it was opened at, so what
// is put up, queued or shown to a crew is not touched by any of this.

import { configKey } from '@boardsesh/queue';
import type { BoardConfig } from '../../components/play-drawer/play-drawer-types';
import type { GymWallKeys } from '../../providers/queue/use-reachable-board-keys';
import { boardLooselyMatches } from './board-matches';

type ClimbAngle = { angle?: number | null };

function withoutRule({ angleFollowsClimb: _rule, ...board }: BoardConfig): BoardConfig {
  return board;
}

/**
 * The board `climb` is drawn on. A board whose angle was chosen comes back as
 * the same object. A climb without an angle keeps the board's, and so does a
 * spray wall: it does not tilt, and a climb nobody logged there can carry the
 * server's default angle instead of the wall's.
 */
export function boardAtClimbAngle(board: BoardConfig, climb: ClimbAngle | null | undefined): BoardConfig {
  if (!board.angleFollowsClimb) {
    return board;
  }
  const climbAngle = board.boardName === 'spray' ? null : climb?.angle;
  return typeof climbAngle === 'number' ? { ...withoutRule(board), angle: climbAngle } : withoutRule(board);
}

type OwnBoard = { boardType: string; layoutId: number; angle: number };

/**
 * Whether climbs on `board` can only be looked at: it is neither the climber's
 * own board model (at any size) nor one at this gym, where Put on {board} walks
 * over to it. With no board picked, or a gym whose boards aren't known, a climb
 * may be able to go up, so the answer is no.
 */
export function previewOnlyLooks(
  board: BoardConfig,
  activeBoard: OwnBoard | null | undefined,
  gymWalls: GymWallKeys,
): boolean {
  return (
    !!activeBoard &&
    gymWalls.listingKnown &&
    !boardLooselyMatches(board, { boardName: activeBoard.boardType, layoutId: activeBoard.layoutId }) &&
    !gymWalls.keys.has(configKey(board))
  );
}

export type TappedPreview<ListedClimb> = { board: BoardConfig; climb: ListedClimb; climbs: ListedClimb[] };

/**
 * A tapped climb's preview: the board it opens on, and the list it walks.
 *
 * A list keeps one entry per climb, so a logbook's older send at another angle
 * walks as the newest one. Where the angle follows the climb, that would bring
 * the tapped climb back at the other angle after a swipe on and back, so the
 * tapped one takes its entry's place.
 */
export function openPreviewAtClimb<ListedClimb extends { uuid: string; angle: number }>(
  tapped: TappedPreview<ListedClimb>,
  activeBoard: OwnBoard | null | undefined,
  gymWalls: GymWallKeys,
): { board: BoardConfig; climbs: ListedClimb[] } {
  const { climb, climbs } = tapped;
  const board = { ...tapped.board, angle: climb.angle };
  if (!previewOnlyLooks(board, activeBoard, gymWalls)) {
    return { board, climbs };
  }
  const listed = climbs.find((entry) => entry.uuid === climb.uuid);
  return {
    board: { ...board, angleFollowsClimb: true },
    climbs: listed && listed !== climb ? climbs.map((entry) => (entry.uuid === climb.uuid ? climb : entry)) : climbs,
  };
}

/** The board after the climber picked `angle` for it: from here the angle holds. */
export function boardAtPickedAngle(board: BoardConfig, angle: number): BoardConfig {
  return { ...withoutRule(board), angle };
}

/** The board already sits at `angle` because it was chosen, so picking it again changes nothing. */
export function isPickedAngle(board: BoardConfig, angle: number): boolean {
  return !board.angleFollowsClimb && board.angle === angle;
}

/**
 * A similar climb at the angle its strip was read for. The strip names the
 * angle each climb was set at beside a grade for the climb on screen, so a
 * board that follows its climbs would show one at the other's angle. Without
 * `angle` (a board whose angle was chosen) the climb comes back as it is.
 */
export function climbAtAngle<T extends ClimbAngle>(climb: T, angle: number | undefined): T {
  return angle === undefined ? climb : { ...climb, angle };
}

/**
 * The angle to ask a playlist's next pages for, so they arrive as the rows on
 * screen did: those of the climber's own board type at its angle, any other at
 * the angle each climb was added at (no angle asked).
 */
export function playlistPageAngle(
  board: BoardConfig,
  activeBoard: Pick<OwnBoard, 'boardType' | 'angle'> | null | undefined,
): number | undefined {
  if (!board.angleFollowsClimb) {
    return board.angle;
  }
  return activeBoard?.boardType === board.boardName ? activeBoard.angle : undefined;
}

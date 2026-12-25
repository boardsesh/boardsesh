import type { Climb } from '@boardsesh/queue';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import { boardSupportsMirroring } from '@boardsesh/board-config';
import { resolvePlaylistClimbRenderBoard } from '../playlists/playlist-climb-render-board';
import type { PlaylistRenderBoard } from '../playlists/use-playlist-render-board';

/** The save behind a row of the list: the newest of the climb's own and its duplicates', as the server lists it. */
export function saveOfListedClimb(climb: Climb): ClimbLaterSave | undefined {
  return climb.boardType
    ? climbLaterStore.getSavesOf({ boardType: climb.boardType, climbUuid: climb.uuid })[0]
    : undefined;
}

/** Whether the climb goes on the board the climber is on: it opens at that board's angle. */
function fitsBoard(climb: Climb, activeBoard: PlaylistRenderBoard | null): boolean {
  return activeBoard !== null && resolvePlaylistClimbRenderBoard(climb, activeBoard)?.incompatible === false;
}

/**
 * The climb the way it was saved. Mirrored, so the picture and the player start
 * in that direction, and at the angle it was saved at. Not the angle on the
 * climber's own board: there it opens at the wall's, so a tick is logged right.
 * The grade can be from another angle (no sends at the saved one, or another
 * layout of the climber's own board), and `statsAngle` makes the row say so.
 */
export function asSavedClimb(climb: Climb, activeBoard: PlaylistRenderBoard | null): Climb {
  const save = saveOfListedClimb(climb);
  if (!save) {
    return climb;
  }
  const mirrored = save.isMirror && climb.layoutId != null && boardSupportsMirroring(save.boardType, climb.layoutId);
  const angle = save.angle !== null && !fitsBoard(climb, activeBoard) ? save.angle : climb.angle;
  if (!mirrored && angle === climb.angle) {
    return climb;
  }
  const statsAngle = climb.statsAngle === undefined ? climb.angle : climb.statsAngle;
  return { ...climb, angle, statsAngle, ...(mirrored ? { mirrored: true } : {}) };
}

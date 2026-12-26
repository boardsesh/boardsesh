import type { Climb } from '@boardsesh/queue';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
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
 * The climb the way it was saved: at the angle it was saved at. Not on the
 * climber's own board. There it opens at the wall's, so a tick is logged right.
 * The grade can be from another angle (no sends at the saved one, or another
 * layout of the climber's own board), and `statsAngle` makes the row say so.
 */
export function asSavedClimb(climb: Climb, activeBoard: PlaylistRenderBoard | null): Climb {
  const savedAngle = saveOfListedClimb(climb)?.angle ?? null;
  if (savedAngle === null || savedAngle === climb.angle || fitsBoard(climb, activeBoard)) {
    return climb;
  }
  return { ...climb, angle: savedAngle, statsAngle: climb.statsAngle === undefined ? climb.angle : climb.statsAngle };
}

import type { ClimbProject } from '@boardsesh/profile-stats';
import type { ActivityTick } from '../../db/queries/get-activity-ticks-local';
import { openClimbInPlayDrawer, type OpenClimbDeps } from '../../lib/open-climb-in-play-drawer';
import type { PlaylistBoardConfig } from '../../lib/playlists/board-details-for-playlist';

/** Back to the wall on a project: Home's row and quick tile both open it this way. */
export function openProjectClimb(
  project: ClimbProject<ActivityTick>,
  boardConfig: PlaylistBoardConfig,
  deps: OpenClimbDeps,
) {
  const { climbUuid, boardType, angle } = project.latest;
  // The climb's own layout, size and sets, so it never opens on a board guessed from its type.
  openClimbInPlayDrawer(
    {
      kind: 'ref',
      climbUuid,
      boardType,
      layoutId: boardConfig.layoutId,
      angle,
      sizeId: boardConfig.sizeId,
      setIds: boardConfig.setIds.join(','),
    },
    deps,
  );
}

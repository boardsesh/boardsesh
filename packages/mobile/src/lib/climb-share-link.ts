import { buildReadableClimbViewPath } from '@boardsesh/play-view/readable-url-utils';
import type { Climb } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../providers/drawer-host-provider';
import { climbShareTarget } from './climb-share-target';
import { CLIMB_SHARE_BASE_URL } from './env';
import { buildSprayClimbSharePath, sprayWallVisibility, type SprayWallVisibility } from './spray/spray-share';
import { getSprayWall } from './spray/spray-wall-registry';

type ShareTarget = { path: string | null; sprayVisibility: SprayWallVisibility | null };

/**
 * Where a share points.
 *
 * A catalogue board shares its readable config-tuple URL. A spray wall has none
 * that www can render, so it shares `/b/{slug}/...`, read off the registered
 * wall at tap time — the play drawer is drawing that wall, so the registry holds
 * it. A private wall, or one the registry does not hold, has no link to give and
 * the share carries the climb name alone rather than a URL that 404s.
 */
function resolveShareTarget(climb: Climb, { boardName, layoutId, sizeId, setIds, angle }: BoardConfig): ShareTarget {
  if (boardName !== 'spray') {
    return {
      path: buildReadableClimbViewPath({
        boardName,
        layoutId,
        sizeId,
        setIds,
        angle,
        climbUuid: climb.uuid,
        climbName: climb.name,
      }),
      sprayVisibility: null,
    };
  }

  const wall = getSprayWall(layoutId);
  if (!wall?.share) {
    return { path: null, sprayVisibility: null };
  }
  return {
    path: buildSprayClimbSharePath({
      slug: wall.share.slug,
      // The wall's own angle when it has one: a wall does not adjust, and a
      // route param can carry a stale angle from a deep link.
      angle: wall.angle ?? angle,
      climbUuid: climb.uuid,
      climbName: climb.name,
      wallUuid: wall.wallUuid,
      isPublic: wall.share.isPublic,
      isUnlisted: wall.share.isUnlisted,
    }),
    sprayVisibility: sprayWallVisibility(wall.share),
  };
}

/** The climb's page on www, and who can open it. Null for a climb that isn't shared at all, such as a draft. */
export function climbShareLink(climb: Climb, board: BoardConfig, mirrored?: boolean) {
  const share = climbShareTarget(climb, board, mirrored);
  if (!share) {
    return null;
  }
  const { path, sprayVisibility } = resolveShareTarget(climb, board);
  const url = path ? `${CLIMB_SHARE_BASE_URL}${path}` : null;
  const isPublic = !climb.is_hidden && (sprayVisibility === null || sprayVisibility === 'public');
  return { url, isPublic, sprayVisibility, highlight: share.highlight };
}

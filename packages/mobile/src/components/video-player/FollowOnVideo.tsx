import { useMemo } from 'react';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import type { ClimbVideoClimber } from '../../lib/video-post/climb-video-requests';
import { FollowClimberButton } from '../play-drawer/climbers/FollowClimberButton';
import { useFollowedUserIds } from '../play-drawer/climbers/use-followed-user-ids';

/** Follow, next to the climber's name. Not there for someone they follow, or until this phone knows. */
export function FollowOnVideo({ climber: { id, displayName } }: { climber: ClimbVideoClimber }) {
  const viewerId = useViewerUserId();
  const { userIds, known } = useFollowedUserIds(viewerId !== null);
  const log = useMemo(() => ({ userId: id, userDisplayName: displayName }), [id, displayName]);
  if (viewerId === null || viewerId === id) {
    return null;
  }
  return known && !userIds.has(id) ? <FollowClimberButton log={log} viewerId={viewerId} /> : null;
}

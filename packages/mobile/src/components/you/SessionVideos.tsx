import { useQueryClient } from '@tanstack/react-query';
import { memo, useCallback, useMemo } from 'react';
import { climbLaterTargetOfTick } from '../../lib/climb-later/climb-later-target';
import { renewBrokenPosters } from '../../lib/climb-videos/crew-posters';
import type { SessionVideos as VideosOfSession } from '../../lib/climb-videos/session-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { ClimbLaterCardBookmark } from '../climb-later/ClimbLaterBookmark';
import { openVideo } from '../video-player/open-video';
import { SessionVideosView } from './SessionVideosView';

/** The videos on a session's card. A tap plays that one. Swipes go through the session's, then its climber's others. */
export const SessionVideos = memo(function SessionVideos({ videos, moreCount }: VideosOfSession) {
  const client = useQueryClient();
  const open = useCallback(
    (video: ShownVideo) =>
      openVideo({
        video,
        list: video.climber ? { videos, from: { kind: 'climber', userId: video.climber.id } } : undefined,
      }),
    [videos],
  );
  const renewPosters = useCallback(() => renewBrokenPosters(client), [client]);

  const [large] = videos;
  const saveTarget = useMemo(
    () =>
      large
        ? climbLaterTargetOfTick({
            boardType: large.climb.boardName,
            climbUuid: large.climb.uuid,
            climbName: large.climb.name,
            angle: large.climb.angle,
            isMirror: large.climb.isMirror,
          })
        : null,
    [large],
  );
  return (
    <SessionVideosView
      videos={videos}
      moreCount={moreCount}
      onOpen={open}
      onPosterError={renewPosters}
      bookmark={
        large?.climb.name && saveTarget ? (
          <ClimbLaterCardBookmark
            target={saveTarget}
            source="feed"
            climberId={large.climber?.id}
            climbName={large.climb.name}
          />
        ) : null
      }
    />
  );
});

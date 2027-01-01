import { useCallback, useRef } from 'react';
import { videosOf } from '../../lib/climb-videos/merge-videos';
import { isPosting, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { openVideo } from '../video-player/open-video';
import type { UserVideoItem } from './use-user-videos';

/** Opens a video from a climber's own page, with the rest of their videos after it. It stays the same function. */
export function useOpenClimberVideo(
  userId: string,
  items: readonly UserVideoItem[],
  pageSize: number | undefined,
  /** For one that isn't up yet. */
  showPosting: () => void,
  restrictedProfile = false,
): (video: ShownVideo) => void {
  const latest = useRef(items);
  latest.current = items;
  return useCallback(
    (video) =>
      isPosting(video)
        ? showPosting()
        : openVideo({
            video,
            list: {
              videos: videosOf(latest.current),
              from: { kind: 'climber', userId, pageSize, restrictedProfile },
            },
            source: 'profile',
          }),
    [userId, pageSize, showPosting, restrictedProfile],
  );
}

import { useCallback, useRef } from 'react';
import { videosOf } from '../../lib/climb-videos/merge-videos';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { openVideo } from '../video-player/open-video';
import type { UserVideoItem } from './use-user-videos';

/** Opens a video from a climber's own page, with the rest of their videos after it. It stays the same function. */
export function useOpenClimberVideo(
  userId: string,
  items: readonly UserVideoItem[],
  pageSize?: number,
): (video: ShownVideo) => void {
  const latest = useRef(items);
  latest.current = items;
  return useCallback(
    (video) =>
      openVideo({ video, list: { videos: videosOf(latest.current), from: { kind: 'climber', userId, pageSize } } }),
    [userId, pageSize],
  );
}

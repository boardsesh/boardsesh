import { useCallback, useSyncExternalStore } from 'react';
import type { ShownVideo } from './shown-video';
import { videoLikes, type VideoLike } from './video-likes';

/** The like on a video as it is now, wherever that video is shown. */
export function useVideoLike({ id, like }: Pick<ShownVideo, 'id' | 'like'>): VideoLike {
  const read = useCallback(() => videoLikes.get(id), [id]);
  return useSyncExternalStore(videoLikes.subscribe, read, read) ?? like;
}

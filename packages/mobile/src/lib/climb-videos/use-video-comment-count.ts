import { useCallback, useSyncExternalStore } from 'react';
import type { ShownVideo } from './shown-video';
import { videoCommentCounts } from './video-comment-counts';

/** How many comments a video has now, wherever that video is shown. */
export function useVideoCommentCount({ id, commentCount }: Pick<ShownVideo, 'id' | 'commentCount'>): number {
  const read = useCallback(() => videoCommentCounts.get(id), [id]);
  return useSyncExternalStore(videoCommentCounts.subscribe, read, read) ?? commentCount;
}

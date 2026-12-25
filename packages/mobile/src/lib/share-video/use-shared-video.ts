import { useCallback, useSyncExternalStore } from 'react';
import { getSharedVideo, getUnopenedVideo, subscribeSharedVideos, type SharedVideo } from './shared-video-store';

/** Null once it is gone: dropped, or from before the app was closed. */
export function useSharedVideo(id: string | undefined): SharedVideo | null {
  const read = useCallback(() => (id === undefined ? null : getSharedVideo(id)), [id]);
  return useSyncExternalStore(subscribeSharedVideos, read, read);
}

/** A shared video that nobody has chosen a climb for yet, because its screen could not open. */
export const useUnopenedVideo = (): SharedVideo | null =>
  useSyncExternalStore(subscribeSharedVideos, getUnopenedVideo, getUnopenedVideo);

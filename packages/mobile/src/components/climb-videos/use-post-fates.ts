import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useStoreList } from '../../hooks/use-store-list';
import { askOwnPost } from '../../lib/climb-videos/ask-own-post';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { postFates, type PostFate } from '../../lib/climb-videos/post-fates';
import { postViews, videoPosts } from '../../lib/video-post/video-posts';

const never = () => () => {};

/**
 * What became of posts that are missing from a list that should have them. Asks the server about each one, once in
 * a while, because a list that ends before them proves nothing.
 */
export function usePostFates(missingIds: readonly string[], isOn: boolean): readonly PostFate[] {
  const key = isOn ? missingIds.join(' ') : '';
  const ids = useMemo(() => (key === '' ? [] : key.split(' ')), [key]);
  useEffect(() => {
    if (ids.length > 0) {
      postFates.look(ids, askOwnPost);
    }
  }, [ids]);
  return useStoreList(ids.length > 0 ? postFates.subscribe : never, () => ids.flatMap((id) => postFates.get(id) ?? []));
}

/** Whether this phone knows that what was posted is not on Boardsesh any more: then only the attempt is left. */
export function isPostGone(id: string): boolean {
  const queued = postViews.byId(id)?.status;
  if (goneVideos.get().has(id) || (queued?.kind === 'failed' && queued.reason === 'removed')) {
    return true;
  }
  return postFates.get(id)?.kind === 'gone' && (!queued || queued.kind === 'live');
}

const subscribeToAll = (listener: () => void) => {
  const stops = [goneVideos, postFates, videoPosts].map(({ subscribe }) => subscribe(listener));
  return () => stops.forEach((stop) => stop());
};

/** Whether any of these saved attempts is on Boardsesh, as far as this phone knows. By the `postId` of each. */
export function useIsPosted(postIds: readonly (string | null)[]): boolean {
  const read = () => postIds.some((id) => id !== null && !isPostGone(id));
  return useSyncExternalStore(postIds.some((id) => id !== null) ? subscribeToAll : never, read, read);
}

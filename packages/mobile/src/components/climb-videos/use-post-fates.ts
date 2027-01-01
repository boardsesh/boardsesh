import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { focusManager } from '@tanstack/react-query';
import { useStoreList } from '../../hooks/use-store-list';
import { askOwnPost } from '../../lib/climb-videos/ask-own-post';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { postFates, type PostFate } from '../../lib/climb-videos/post-fates';
import { postViews, videoPosts } from '../../lib/video-post/video-posts';

type Subscribe = (listener: () => void) => () => void;

const never: Subscribe = () => () => {};
const toEach =
  (...stores: readonly Subscribe[]): Subscribe =>
  (listener) => {
    const stops = stores.map((subscribe) => subscribe(listener));
    return () => stops.forEach((stop) => stop());
  };
const toThisPhone = toEach(goneVideos.subscribe, videoPosts.subscribe);
/** News of this phone's posts, and of what became of them. */
export const toPosts = toEach(goneVideos.subscribe, videoPosts.subscribe, postFates.subscribe);

/** The server may not know this one yet, or not all of it. This phone does. */
const isSending = (id: string) => {
  const queued = postViews.byId(id);
  return queued !== null && queued.status.kind !== 'live';
};

/**
 * What became of posts that are missing from a list that should have them. Asks the server about each one, once in
 * a while, because a list that ends before them proves nothing. Never about one that this phone is still sending
 * or has just deleted.
 */
export function usePostFates(missingIds: readonly string[], isOn: boolean): readonly PostFate[] {
  const key = isOn ? missingIds.join(' ') : '';
  const missing = useMemo(() => (key === '' ? [] : key.split(' ')), [key]);
  const ids = useStoreList(missing.length > 0 ? toThisPhone : never, () =>
    missing.filter((id) => !goneVideos.get().has(id) && !isSending(id)),
  );
  useEffect(() => {
    if (ids.length === 0) {
      return undefined;
    }
    const look = () => postFates.look(ids, askOwnPost);
    look();
    // The last answer can have failed or be old by now. `look` itself decides who is due.
    const stops = [postFates.onAnswer(look), focusManager.subscribe((isFocused) => isFocused && look())];
    return () => stops.forEach((stop) => stop());
  }, [ids]);
  return useStoreList(ids.length > 0 ? postFates.subscribe : never, () => ids.flatMap((id) => postFates.get(id) ?? []));
}

/** What a post is called now, by each old id that a saved attempt may still go by. */
export const usePostNames = () => useSyncExternalStore(postFates.subscribe, postFates.names, postFates.names);

/** Whether this phone knows that what was posted is not on Boardsesh any more: then only the attempt is left. */
export function isPostGone(postId: string): boolean {
  const id = postFates.names().get(postId) ?? postId;
  const queued = postViews.byId(id)?.status;
  if (goneVideos.get().has(id) || (queued?.kind === 'failed' && queued.reason === 'removed')) {
    return true;
  }
  return postFates.get(id)?.kind === 'gone' && !isSending(id);
}

/**
 * A saved video keeps its post ID after deletion or failure. Until this phone knows otherwise, assume the slot
 * is taken. A retry can be uploading under a new ID while the old post is gone.
 */
export function occupiesSendSlot(postId: string): boolean {
  const id = postFates.names().get(postId) ?? postId;
  const queued = postViews.byId(id)?.status;
  if (queued?.kind === 'failed') {
    return queued.reason === 'slot-taken';
  }
  if (isPostGone(postId)) {
    return false;
  }
  const known = postFates.get(id);
  return !!queued || known?.kind !== 'there' || known.row.state !== 'FAILED';
}

/** Whether any of these saved attempts is on Boardsesh, as far as this phone knows. By the `postId` of each. */
export function useIsPosted(postIds: readonly (string | null)[]): boolean {
  const read = () => postIds.some((id) => id !== null && !isPostGone(id));
  return useSyncExternalStore(postIds.some((id) => id !== null) ? toPosts : never, read, read);
}

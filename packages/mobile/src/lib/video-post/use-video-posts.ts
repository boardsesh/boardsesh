import { useSyncExternalStore } from 'react';
import { NO_POSTS, type PostView } from './post-views';
import { climberAsked } from './climber-asked';
import { postViews, videoPosts } from './video-posts';

export type PostingClimb = { boardName: string; climbUuid: string };

/** The signed-in climber's posts in queue order. A null climb opens the whole library. */
export function useVideoPosts(project: PostingClimb | null): readonly PostView[] {
  const read = project ? () => postViews.onClimb(project.boardName, project.climbUuid) : postViews.all;
  return useSyncExternalStore(videoPosts.subscribe, read, read);
}

const noPosts = () => NO_POSTS;

/** The signed-in climber's videos on their way to any climb. None while `enabled` is false: on someone else's page. */
export function useAllVideoPosts(enabled: boolean): readonly PostView[] {
  const read = enabled ? postViews.all : noPosts;
  return useSyncExternalStore(videoPosts.subscribe, read, read);
}

/**
 * One video on its way, or null once there is nothing left to say about it. One that the server gave
 * up on because the parts came in too slowly starts over by itself, once, under a new id. This is null
 * then, and `useVideoPosts` has the new one.
 */
export function useVideoPost(id: string | null): PostView | null {
  const read = () => (id === null ? null : postViews.byId(id));
  return useSyncExternalStore(videoPosts.subscribe, read, read);
}

/**
 * What a climber can do with a video on its way. Plain functions that never change, so a button
 * that only acts takes them from here and never draws again for a percentage.
 */
export const videoPostActions = {
  /** Hands over everything they said yes to. The screen can close right after. */
  add: (...args: Parameters<typeof videoPosts.add>) => {
    climberAsked();
    return videoPosts.add(...args);
  },
  /**
   * Resolves with the video's id once it is safely copied. Rejects with `PostNotQueued`. A job calls this when its cut
   * is done, also one that goes on by itself after a restart (`ResumePosts`), so it is not the climber asking: `add` is.
   */
  post: videoPosts.post,
  /** Returns the id to follow from now on: a video the server gave up on goes up as a new one. */
  tryAgain: (id: string) => {
    climberAsked();
    return videoPosts.tryAgain(id);
  },
  /** Stops it and deletes the copy on this phone. The climber's own file stays. */
  discard: videoPosts.discard,
  // Not `useMobileData`: React would take that for a hook.
  allowMobileData: (id: string) => {
    climberAsked();
    videoPosts.chooseData(id, 'allowed');
  },
  waitForWifi: (id: string) => videoPosts.chooseData(id, 'wait'),
};

import { useSyncExternalStore } from 'react';
import { isCutting, subscribeCutting } from './cutting';
import { createPostingRun, type PostingNow } from './posting-now';
import { postViews, videoPosts } from './video-posts';

/** The one there is: `VideoPostRuntime` listens for as long as the app runs, so a run is counted from its start. */
export const postingRun = createPostingRun({ subscribe: videoPosts.subscribe, views: postViews });

/** All they are posting, in one line. It changes with every whole percent, so only a component of its own reads it. */
export const usePostingNow = (): PostingNow | null =>
  useSyncExternalStore(postingRun.subscribe, postingRun.now, postingRun.now);

/** For a dot: one that failed counts for more than all that is on its way. */
export type PostingState = 'posting' | 'failed' | null;
const postingState = (): PostingState => {
  const now = postingRun.now();
  return now && (now.failed > 0 ? 'failed' : 'posting');
};
export const usePostingState = (): PostingState =>
  useSyncExternalStore(postingRun.subscribe, postingState, postingState);

export const useIsCutting = (): boolean => useSyncExternalStore(subscribeCutting, isCutting, isCutting);

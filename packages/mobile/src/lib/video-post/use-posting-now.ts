import { useMemo, useSyncExternalStore } from 'react';
import { isCutting, subscribeCutting } from './cutting';
import { createPostingRun, type PostingNow } from './posting-now';
import type { PostingClimb } from './use-video-posts';
import { postViews, videoPosts } from './video-posts';

/** The one there is: `VideoPostRuntime` listens for as long as the app runs, so a run is counted from its start. */
export const postingRun = createPostingRun({ subscribe: videoPosts.subscribe, views: postViews });

/** Keep a climb's counts separate from the account-wide run used by the tab badge and notifications. */
export function usePostingNow(project?: PostingClimb | null): PostingNow | null {
  const { boardName, climbUuid } = project ?? {};
  const run = useMemo(() => {
    if (boardName === undefined || climbUuid === undefined) {
      return postingRun;
    }
    return createPostingRun({
      subscribe: videoPosts.subscribe,
      views: { all: () => postViews.onClimb(boardName, climbUuid) },
    });
  }, [boardName, climbUuid]);
  return useSyncExternalStore(run.subscribe, run.now, run.now);
}

/** For a dot: one that failed counts for more than all that is on its way. */
export type PostingState = 'posting' | 'failed' | null;
const postingState = (): PostingState => {
  const now = postingRun.now();
  return now && (now.failed > 0 ? 'failed' : 'posting');
};
export const usePostingState = (): PostingState =>
  useSyncExternalStore(postingRun.subscribe, postingState, postingState);

export const useIsCutting = (): boolean => useSyncExternalStore(subscribeCutting, isCutting, isCutting);

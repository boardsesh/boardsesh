import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { clearVideosOfOthers } from '../../lib/account-files';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { keepListsInStep } from '../../lib/climb-videos/keep-lists-in-step';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { reportHandledError } from '../../lib/error-reporting';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { useIsCutting } from '../../lib/video-post/use-posting-now';
import { videoPosts } from '../../lib/video-post/video-posts';
import { useAuth } from '../../providers/auth-provider';
import { KeepPostsRunning } from './KeepPostsRunning';
import { PostedToast } from './PostedToast';
import { ResumePosts } from './ResumePosts';

/**
 * Points the video queue at the signed-in account, so a video goes on when its screen is closed or
 * the app was. The queue stops as soon as nobody is signed in. The videos another account left on
 * this phone go, comparisons included. What was still being made ready goes on too (`ResumePosts`). The lists on a climb and a profile hear when one went live, and so does
 * the climber once all of them are. On iOS 26 the system keeps the app running for them meanwhile (`KeepPostsRunning`).
 */
export function VideoPostRuntime() {
  const { isAuthenticated } = useAuth();
  const { userId } = useStoredUserId(isAuthenticated);
  const owner = isAuthenticated ? (userId ?? null) : null;
  useEffect(() => {
    // First, so nothing of the account before is on its way when its files go.
    videoPosts.setOwner(owner);
    if (owner !== null) {
      clearVideosOfOthers(owner).catch((error: unknown) =>
        reportHandledError(error, { tags: { source: 'account-files' } }),
      );
    }
  }, [owner]);
  const client = useQueryClient();
  useEffect(() => keepListsInStep(videoPosts, goneVideos, () => refreshVideoLists(client)), [client]);
  // Making a copy stops when the phone locks, and the screen they posted from is gone by then.
  // With the `long-tasks` flag on `KeepTasksAwake` does this.
  const isCutting = useIsCutting();
  useKeepAwakeWhile(isCutting && !isLongTasksOn(), 'video-post');
  return owner === null ? null : (
    <>
      <PostedToast owner={owner} />
      <ResumePosts key={owner} owner={owner} />
      <KeepPostsRunning key={`running-${owner}`} />
    </>
  );
}

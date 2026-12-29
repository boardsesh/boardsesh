import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { clearVideosOfOthers } from '../../lib/account-files';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { keepListsInStep } from '../../lib/climb-videos/keep-lists-in-step';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { reportHandledError } from '../../lib/error-reporting';
import { videoPosts } from '../../lib/video-post/video-posts';
import { useAuth } from '../../providers/auth-provider';
import { PostedToast } from './PostedToast';
import { ResumePosts } from './ResumePosts';

/**
 * Points the video queue at the signed-in account, so a video goes on when its screen is closed or
 * the app was. The queue stops as soon as nobody is signed in. The videos another account left on
 * this phone go, comparisons included. What was still being made ready goes on too (`ResumePosts`). The lists on a climb and a profile hear when one went live, and so does
 * the climber once all of them are. The system keeps the app running for them meanwhile (`BackgroundPolicy`).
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
  return owner === null ? null : (
    <>
      <PostedToast owner={owner} />
      <ResumePosts key={owner} owner={owner} />
    </>
  );
}

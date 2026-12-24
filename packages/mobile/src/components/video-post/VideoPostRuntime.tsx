import { useEffect } from 'react';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { clearVideosOfOthers } from '../../lib/account-files';
import { reportHandledError } from '../../lib/error-reporting';
import { videoPosts } from '../../lib/video-post/video-posts';
import { useAuth } from '../../providers/auth-provider';

/**
 * Points the video queue at the signed-in account, so a video goes on when its screen is closed or
 * the app was. The queue stops as soon as nobody is signed in. The videos another account left on
 * this phone go, comparisons included.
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
  return null;
}

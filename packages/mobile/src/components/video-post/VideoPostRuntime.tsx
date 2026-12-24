import { useEffect } from 'react';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { videoPosts } from '../../lib/video-post/video-posts';
import { useAuth } from '../../providers/auth-provider';

/**
 * Points the video queue at the signed-in account, so a video goes on when its screen is closed or
 * the app was. The queue stops as soon as nobody is signed in.
 */
export function VideoPostRuntime() {
  const { isAuthenticated } = useAuth();
  const { userId } = useStoredUserId(isAuthenticated);
  const owner = isAuthenticated ? (userId ?? null) : null;
  useEffect(() => videoPosts.setOwner(owner), [owner]);
  return null;
}

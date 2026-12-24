import { clearStoredSprayPhotos } from './spray/spray-photo-store';
import { clearComparisons } from './video-compare/comparison-store';
import { clearVideoPosts } from './video-post/clear-video-posts';

/** For a sign-out, before the account can no longer ask the server to delete anything. */
export { takeBackVideoPosts } from './video-post/posts-at-work';

/**
 * Files on this phone that belong to whoever is signed in, for every way an
 * account leaves it. An expired session keeps the climber's own videos, both
 * the comparisons and the ones still on their way to a climb: they exist nowhere
 * else, and only their owner can open or post them. The next account to sign in
 * removes them.
 *
 * `signedIn` is that next account, when it is there already. It may have posted
 * a video of its own by now, and that one stays.
 */
export function clearAccountFiles({
  keepVideos = false,
  signedIn = null,
}: { keepVideos?: boolean; signedIn?: string | null } = {}): void {
  clearStoredSprayPhotos();
  if (!keepVideos) {
    clearComparisons();
    clearVideoPosts(signedIn);
  }
}

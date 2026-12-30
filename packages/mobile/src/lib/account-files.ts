import { isSignedInAs } from './is-signed-in-as';
import { clearStoredSprayPhotos } from './spray/spray-photo-store';
import { clearComparisons } from './video-compare/comparison-store';
import { clearVideoPosts } from './video-post/clear-video-posts';
import { stopNativeUploads } from './video-post/native-uploads';

/** For a sign-out, before the account can no longer ask the server to delete anything. */
export { takeBackVideoPosts } from './video-post/posts-at-work';

/** A climber's own videos: the comparisons, and the ones on their way to a climb. */
function clearVideos(keep: string | null): void {
  clearComparisons(keep);
  clearVideoPosts(keep);
}

/**
 * Files on this phone that belong to whoever is signed in, for every way an
 * account leaves it. An expired session keeps the climber's own videos, both
 * the comparisons and the ones still on their way to a climb: they exist nowhere
 * else, and only their owner can open or post them. The next account to sign in
 * removes them, see `clearVideosOfOthers`.
 *
 * `signedIn` is that next account, when it is there already. It may have saved
 * or posted a video of its own by now, and that one stays.
 */
export function clearAccountFiles({
  keepVideos = false,
  signedIn = null,
}: { keepVideos?: boolean; signedIn?: string | null } = {}): void {
  clearStoredSprayPhotos();
  // Also when the videos stay: nothing goes up for an account that left, and the links it had are deleted.
  stopNativeUploads(signedIn);
  if (!keepVideos) {
    clearVideos(signedIn);
  }
}

/**
 * For every account that signs in, and at every start with one signed in. Whoever else left videos
 * on this phone is not here any more, so nobody can open or send them. The offline database can't
 * tell: a session that ran out while the app was open leaves nobody's name in it.
 */
export async function clearVideosOfOthers(signedIn: string): Promise<void> {
  if (await isSignedInAs(signedIn)) {
    stopNativeUploads(signedIn);
    clearVideos(signedIn);
  }
}

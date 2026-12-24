import { clearStoredSprayPhotos } from './spray/spray-photo-store';
import { clearComparisons } from './video-compare/comparison-store';
import { clearVideoPosts } from './video-post/clear-video-posts';

/**
 * Files on this phone that belong to whoever is signed in, for every way an
 * account leaves it. An expired session keeps the climber's own videos, both
 * the comparisons and the ones still on their way to a climb: they exist nowhere
 * else, only their owner can open or post them, and the next account to sign in
 * removes them.
 */
export function clearAccountFiles({ keepVideos = false } = {}): void {
  clearStoredSprayPhotos();
  if (!keepVideos) {
    clearComparisons();
    clearVideoPosts();
  }
}

import { clearStoredSprayPhotos } from './spray/spray-photo-store';
import { clearComparisons } from './video-compare/comparison-store';

/**
 * Files on this phone that belong to whoever is signed in, for every way an
 * account leaves it. An expired session keeps the comparisons: they exist
 * nowhere else, only their owner can open them, and the next account to sign in
 * removes them.
 */
export function clearAccountFiles({ keepComparisons = false } = {}): void {
  clearStoredSprayPhotos();
  if (!keepComparisons) {
    clearComparisons();
  }
}

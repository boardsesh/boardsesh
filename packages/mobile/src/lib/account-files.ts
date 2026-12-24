import { clearStoredSprayPhotos } from './spray/spray-photo-store';
import { clearComparisons } from './video-compare/comparison-store';

/** Files on this phone that belong to whoever is signed in, for every way an account leaves it. */
export function clearAccountFiles(): void {
  clearStoredSprayPhotos();
  clearComparisons();
}

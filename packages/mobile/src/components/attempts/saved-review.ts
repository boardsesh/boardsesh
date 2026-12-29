import type { ReviewClip } from '../../lib/attempts/review';
import type { SavedReview } from './ReviewSaved';

/** What the screen after a save needs of the videos that it filed. */
export const savedReview = (filed: readonly ReviewClip[], book: SavedReview['book']): SavedReview => ({
  ids: filed.map(({ id }) => id),
  // Only descriptors. The files belong to the archive.
  covers: filed.slice(0, 3),
  linked: filed.filter(({ link }) => link !== undefined).length,
  undated: new Set(filed.filter(({ filmedMs }) => filmedMs === null).map(({ id }) => id)),
  book,
});

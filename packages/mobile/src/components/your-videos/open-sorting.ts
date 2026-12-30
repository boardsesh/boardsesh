import type { ReviewSession } from '../../lib/attempts/review-session';
import type { Archive } from '../../lib/attempts/use-archive';
import { openReview, type ReviewIntent } from '../attempts/open-review';

/** From here, or from the videos of one session, which stays the one that it is about. */
const reviewFor = (
  archive: Archive,
  mode: ReviewIntent['mode'],
  session?: ReviewSession,
  hidden?: ReadonlySet<string>,
) => {
  const surface = session ? 'session' : 'library';
  if (hidden) {
    openReview(archive, mode, surface, session, hidden);
  } else if (session) {
    openReview(archive, mode, surface, session);
  } else {
    openReview(archive, mode, surface);
  }
};

/** From "N videos to sort" to wherever the climber gives them a climb and a result. The only way there from here. */
export const openSorting = (archive: Archive, session?: ReviewSession, hidden?: ReadonlySet<string>) =>
  reviewFor(archive, 'resume', session, hidden);
/** What the last import filed by itself, with Undo. */
export const openFiled = (archive: Archive) => openReview(archive, 'resume', 'library', undefined, undefined, 'done');
/** The phone's picker, and then the same place: without a climb each video still needs one. */
export const importToSort = (archive: Archive, session?: ReviewSession) => reviewFor(archive, 'add', session);

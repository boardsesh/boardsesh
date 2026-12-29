import { router } from 'expo-router';
import type { VideoImportSurface } from '@boardsesh/analytics';
import { useEffect, useState } from 'react';
import { hasFailed, useImportJob } from '../../lib/attempts/import-job-state';
import type { ReviewSession } from '../../lib/attempts/review-session';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';

// In-memory launch intent. Neither deep links nor restored routes should open Photos.
export type ReviewIntent = {
  archive: Archive;
  /** `add` always opens Photos, even with older videos waiting. `resume` carries on with those. */
  mode: 'add' | 'resume';
  /** Where it was opened from, for the count of imports started. */
  surface: VideoImportSurface;
  session?: ReviewSession;
  /**
   * Waiting videos that this visit is not about, for a review of one climb. It names what to leave out, so that
   * videos that are imported or split inside the review still show, and so does one whose climb they change.
   */
  hidden?: ReadonlySet<string>;
};
let pending: ReviewIntent | null = null;
export function openReview(
  archive: Archive,
  mode: ReviewIntent['mode'],
  surface: VideoImportSurface,
  session?: ReviewSession,
  hidden?: ReadonlySet<string>,
) {
  if (archive.current() && pending?.archive !== archive) {
    pending = { archive, mode, surface, session, ...(hidden && { hidden }) };
    router.push('/review-videos');
  }
}
/** Opens the review, or goes back to the one that is open under other screens: there is only ever one. */
export function showReview(archive: Archive, isOpen: boolean) {
  if (isOpen) {
    router.dismissTo('/review-videos');
  } else {
    openReview(archive, 'resume', 'library');
  }
}
export const reviewIntent = () => pending;
export function clearIntent(intent: ReviewIntent | null) {
  if (pending === intent) {
    pending = null;
  }
}

type Summary = { count: number; bytes: number };
const empty: Summary = { count: 0, bytes: 0 };
/** The last answer. The Logbook draws its rows anew with each filter, and "Review videos" must not blink with them. */
const summaries = new WeakMap<Archive, Summary>();
export function useReviewSummary(archive: Archive | null) {
  const revision = useArchiveRevision();
  const isUnfinished = hasFailed(useImportJob(archive));
  const [read, setRead] = useState<{ archive: Archive; summary: Summary }>();
  useEffect(() => {
    if (!archive) {
      return;
    }
    let here = true;
    void archive
      .reviewSummary()
      .then((summary) => {
        if (here && archive.current()) {
          summaries.set(archive, summary);
          setRead({ archive, summary });
        }
      })
      .catch(() => {});
    return () => {
      here = false;
    };
  }, [archive, revision]);
  const last = archive ? summaries.get(archive) : undefined;
  const { count, bytes } = (read?.archive === archive ? read?.summary : last) ?? empty;
  // Videos that did not come through wait there too, with their Try again.
  return { count, bytes, isWaiting: count > 0 || isUnfinished };
}

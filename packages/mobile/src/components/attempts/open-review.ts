import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import type { ReviewSession } from '../../lib/attempts/review-session';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';

// In-memory launch intent. Neither deep links nor restored routes should open Photos.
export type ReviewIntent = {
  archive: Archive;
  /** `add` always opens Photos, even with older videos waiting. `resume` carries on with those. */
  mode: 'add' | 'resume';
  session?: ReviewSession;
};
let pending: ReviewIntent | null = null;
export function openReview(archive: Archive, mode: ReviewIntent['mode'], session?: ReviewSession) {
  if (archive.current() && pending?.archive !== archive) {
    pending = { archive, mode, session };
    router.push('/review-videos');
  }
}
export const reviewIntent = () => pending;
export function clearIntent(intent: ReviewIntent | null) {
  if (pending === intent) {
    pending = null;
  }
}

const empty = { count: 0, bytes: 0 };
export function useReviewSummary(archive: Archive | null) {
  const revision = useArchiveRevision();
  const [read, setRead] = useState<{ archive: Archive; count: number; bytes: number }>();
  useEffect(() => {
    if (!archive) {
      return;
    }
    let here = true;
    void archive
      .reviewSummary()
      .then((summary) => {
        if (here && archive.current()) {
          setRead({ archive, ...summary });
        }
      })
      .catch(() => {});
    return () => {
      here = false;
    };
  }, [archive, revision]);
  return read && read.archive === archive ? read : empty;
}

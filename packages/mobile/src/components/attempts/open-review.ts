import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';

// In-memory launch intent. Neither deep links nor restored routes should open Photos.
let pending: Archive | null = null;
export function openReview(archive: Archive) {
  if (archive.current() && pending !== archive) {
    pending = archive;
    router.push('/review-videos');
  }
}
export const reviewIntent = () => pending;
export function clearIntent(archive: Archive | null) {
  if (pending === archive) {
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

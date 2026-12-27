import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ProjectUsage } from '../../../lib/attempts/types';
import { useArchive, useArchiveRevision, type Archive } from '../../../lib/attempts/use-archive';
import { useComparedVideos } from './use-compared-videos';

/** What the private library holds and takes up, and what still waits to be sorted, read in one go. */
export type StoredLibrary = { projects: readonly ProjectUsage[]; toSort: { count: number; bytes: number } };

/** The last answer. The Storage page opens with what the page before it already knew, instead of filling in later. */
const answers = new WeakMap<Archive, StoredLibrary>();

export function useStoredLibrary(archive: Archive | null) {
  const revision = useArchiveRevision();
  const [read, setRead] = useState<{ archive: Archive; library: StoredLibrary }>();
  const [failed, setFailed] = useState<Archive | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!archive) {
      return;
    }
    let isHere = true;
    void Promise.all([archive.usage(), archive.reviewSummary()]).then(
      ([projects, toSort]) => {
        if (isHere && archive.current()) {
          const library = { projects, toSort };
          answers.set(archive, library);
          setRead({ archive, library });
          setFailed(null);
        }
      },
      () => isHere && setFailed(archive),
    );
    return () => {
      isHere = false;
    };
  }, [archive, revision, tries]);
  const last = archive ? (answers.get(archive) ?? null) : null;
  const library = read && read.archive === archive ? read.library : last;
  return {
    library,
    /** Nothing is known at all. After an answer a failure only means that the page is a little behind. */
    hasFailed: archive !== null && library === null && failed === archive,
    retry: useCallback(() => {
      setFailed(null);
      setTries((count) => count + 1);
    }, []),
  };
}

export const totalOf = (
  { projects }: StoredLibrary,
  field: 'count' | 'localBytes' | 'cloudBytes' | 'reclaimable',
): number => projects.reduce((sum, project) => sum + project[field], 0);

/** Everything about videos that takes up room: the private library, what waits to be sorted, and comparisons. */
export function useVideoStorage(compares: boolean) {
  const archive = useArchive();
  const { library, hasFailed, retry } = useStoredLibrary(archive);
  const compared = useComparedVideos(compares);
  /** On this phone. Null until all of it is known, so the number never climbs while somebody looks at it. */
  const bytes = useMemo(() => {
    if ((archive && !library) || (compares && !compared)) {
      return null;
    }
    const ofLibrary = library ? totalOf(library, 'localBytes') + library.toSort.bytes : 0;
    return ofLibrary + (compared?.bytes ?? 0);
  }, [archive, library, compares, compared]);
  return { archive, library, hasFailed, retry, compared, bytes };
}

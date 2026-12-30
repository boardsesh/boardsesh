import { useEffect, useMemo, useState } from 'react';
import type { CheckContext } from '../../lib/attempts/check-questions/types';
import type { ImportRun } from '../../lib/attempts/import-pipeline/state';
import type { FiledLog, ReviewClip } from '../../lib/attempts/review';
import type { ReviewSession } from '../../lib/attempts/review-session';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { useReviewMatches } from '../../lib/attempts/use-review-matches';

const NO_CLIPS: readonly ReviewClip[] = [];

/**
 * What the questions go by. The run's own, so that they and what it files never disagree. Videos that waited since an
 * earlier import have no run, and are matched here instead.
 */
export function useCheckContext(
  archive: Archive,
  run: ImportRun | null,
  clips: readonly ReviewClip[],
  session?: ReviewSession,
  /** Of the videos that the run has nothing to do with. */
  leftover?: CheckContext['turns'],
): { context: CheckContext; isReading: boolean } {
  // A run whose climb was known before it started never read the logbook.
  const ofRun = run?.match?.isLogbookKnown && !run.preset ? run.match.context : null;
  const { matches, logs, recent, since, loading } = useReviewMatches(archive, ofRun ? NO_CLIPS : clips, session);
  const revision = useArchiveRevision();
  const [filed, setFiled] = useState<ReadonlyMap<string, FiledLog>>();
  const isOwn = ofRun === null;
  useEffect(() => {
    if (!isOwn) {
      return undefined;
    }
    let isHere = true;
    void archive
      .filedOutcomes()
      .then((found) => isHere && setFiled(found))
      .catch(() => {});
    return () => {
      isHere = false;
    };
  }, [archive, isOwn, revision]);
  const byRun = run?.turns;
  const turns = useMemo(() => (leftover?.size ? new Map([...leftover, ...(byRun ?? [])]) : byRun), [leftover, byRun]);
  const context = useMemo(() => {
    if (ofRun) {
      return leftover?.size ? { ...ofRun, turns } : ofRun;
    }
    return { matches, logs, recent, since, filed, turns };
  }, [ofRun, matches, logs, recent, since, filed, turns, leftover]);
  return { context, isReading: isOwn && loading };
}

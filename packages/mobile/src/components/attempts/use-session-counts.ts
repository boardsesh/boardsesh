import { useEffect, useState } from 'react';
import { isImporting, useImportJob } from '../../lib/attempts/import-job-state';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { SessionVideoCounts } from '../../lib/attempts/session-videos';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';

/**
 * How many videos of a session wait to be sorted, and how many are saved. Undefined until read, so what is drawn from
 * it never changes its mind on screen. Read once more when an import ends, because only then every video is known to
 * be from this session.
 */
export function useSessionCounts(archive: Archive | null, session: ReviewSession | undefined) {
  const isBusy = isImporting(useImportJob(archive));
  const revision = useArchiveRevision();
  const [read, setRead] = useState<{ archive: Archive; session: ReviewSession; counts: SessionVideoCounts }>();
  useEffect(() => {
    if (!archive || !session) {
      return;
    }
    let here = true;
    void archive
      .sessionVideos(session)
      .catch(() => ({ waiting: 0, saved: 0 }))
      .then((counts) => {
        if (here && archive.current()) {
          setRead({ archive, session, counts });
        }
      });
    return () => {
      here = false;
    };
  }, [archive, session, revision, isBusy]);
  return read && read.archive === archive && read.session === session ? read.counts : undefined;
}

import { useEffect, useRef, useState } from 'react';
import { playableAttempts } from '../../lib/attempts/playable-attempts';
import type { ReviewSession } from '../../lib/attempts/review-session';
import { sessionSendIds } from '../../lib/attempts/session-videos';
import type { Attempt } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';

type Source = readonly string[] | ReviewSession;
type Loaded = { archive: Archive; source: Source; clips: readonly Attempt[] };

/** Recheck the session on entry, then follow the same videos through any log changes during posting. */
export function useSavedClips(archive: Archive, source: Source, mode: 'live' | 'batch' = 'live') {
  const revision = useArchiveRevision();
  const [read, setRead] = useState<Loaded>();
  const batch = useRef<{ archive: Archive; source: ReviewSession; ids: readonly string[] } | null>(null);
  useEffect(() => {
    let here = true;
    void archive
      .run(async () => {
        const saved = batch.current;
        let ids: readonly string[];
        if (!('id' in source)) {
          ids = source;
        } else if (saved && saved.archive === archive && saved.source === source && mode === 'batch') {
          ids = saved.ids;
        } else {
          ids = await sessionSendIds(archive.catalog.db, source);
        }
        const found = ids.length ? await playableAttempts(archive, ids) : [];
        if (!('id' in source) && mode !== 'batch') {
          return found;
        }
        // Restore session or selection order after the IN query. The first pick wins tied timestamps.
        const byId = new Map(found.map((clip) => [clip.id, clip]));
        return ids.flatMap((id) => byId.get(id) ?? []);
      })
      .then((clips) => {
        if (here && archive.current()) {
          const isSameBatch = batch.current?.archive === archive && batch.current.source === source;
          if (mode === 'batch' && 'id' in source && !isSameBatch) {
            batch.current = { archive, source, ids: clips.map(({ id }) => id) };
          }
          setRead({ archive, source, clips });
        }
      })
      .catch(() => {
        if (here && archive.current()) {
          // A temporary read failure must not drop a selection, its discard prompt or a receipt.
          setRead((previous) => {
            const keep = mode === 'batch' || !('id' in source);
            return keep && previous?.archive === archive && previous.source === source
              ? previous
              : { archive, source, clips: [] };
          });
        }
      });
    return () => {
      here = false;
    };
  }, [archive, source, revision, mode]);
  if (!read || read.archive !== archive || read.source !== source || !archive.current()) {
    return null;
  }
  return read.clips;
}

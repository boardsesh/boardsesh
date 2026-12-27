import { useEffect, useState } from 'react';
import { playableAttempts } from '../../lib/attempts/playable-attempts';
import type { Attempt } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';

/**
 * Read back from the archive, so a climb or a log changed from here shows when the climber returns. Null until the
 * first answer.
 */
export function useSavedClips(archive: Archive, ids: readonly string[]): readonly Attempt[] | null {
  const revision = useArchiveRevision();
  const [clips, setClips] = useState<readonly Attempt[] | null>(null);
  useEffect(() => {
    let here = true;
    void archive
      .run(() => playableAttempts(archive, ids))
      .then((found) => {
        if (here && archive.current()) {
          setClips(found);
        }
      })
      // The videos are saved. Without this list they are still in My attempts.
      .catch(() => {
        if (here) {
          setClips((before) => before ?? []);
        }
      });
    return () => {
      here = false;
    };
  }, [archive, ids, revision]);
  return clips;
}

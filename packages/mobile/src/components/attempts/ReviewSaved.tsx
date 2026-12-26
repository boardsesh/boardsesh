import { useEffect, useMemo, useState } from 'react';
import { getDatabaseHandle } from '../../db';
import { attachmentSession } from '../../lib/attempts/attachment-session';
import type { ReviewClip } from '../../lib/attempts/review';
import { filmedDuring, type ReviewSession } from '../../lib/attempts/review-session';
import { savedPiles, type SavedPile } from '../../lib/attempts/saved-piles';
import type { Attempt } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { LogSend } from './LogSend';
import { openAttempts } from './open-attempts';
import { ReviewSavedView } from './ReviewSavedView';

export type SavedReview = {
  ids: readonly string[];
  covers: readonly ReviewClip[];
  /** Videos whose send may be logged already, or without a film date to log it on. */
  settled: ReadonlySet<string>;
};
type Props = { archive: Archive; saved: SavedReview; session?: ReviewSession };

/** Read back from the archive, so a climb or a log changed from here shows when the climber returns. */
function useSavedClips(archive: Archive, ids: readonly string[]) {
  const revision = useArchiveRevision();
  const [clips, setClips] = useState<readonly Attempt[]>([]);
  useEffect(() => {
    let here = true;
    void archive
      .run(() => archive.catalog.byIds(ids))
      .then((found) => {
        if (here && archive.current()) {
          setClips(found);
        }
      })
      // The videos are saved. Without this list they are still in My attempts.
      .catch(() => {});
    return () => {
      here = false;
    };
  }, [archive, ids, revision]);
  return clips;
}

/** What came of the save: every climb leads to its videos, and a send nobody logged can still be logged. */
export function ReviewSaved({ archive, saved, session }: Props) {
  const { ids, covers, settled } = saved;
  const clips = useSavedClips(archive, ids);
  const [logged, setLogged] = useState<ReadonlySet<string>>(new Set());
  const [logging, setLogging] = useState<SavedPile>();
  const piles = useMemo(() => savedPiles(clips, new Set([...settled, ...logged])), [clips, settled, logged]);

  const link = async ({ project, clips: filed }: SavedPile, tickUuid: string | null) => {
    const linked = filed.map(({ id }) => id);
    // First, so the same send is never offered twice, whatever happens to the link.
    setLogged((before) => new Set([...before, ...linked]));
    if (!tickUuid || tickUuid.startsWith('temp-') || !archive.current()) {
      return;
    }
    try {
      const sessionId = await attachmentSession(getDatabaseHandle(), archive.owner, project, filed, tickUuid);
      await archive.attach(linked, tickUuid, sessionId);
    } catch {
      // The log is in the logbook. My attempts can still attach the videos to it.
    }
  };

  return (
    <>
      <ReviewSavedView
        archive={archive}
        count={ids.length}
        covers={covers}
        piles={piles}
        logged={logged}
        isBackedUp={!!archive.sync?.enabled}
        onOpen={({ project }) => openAttempts({ ...project, tickUuid: null, sessionId: null }, archive.owner)}
        onLog={setLogging}
      />
      {logging ? (
        <LogSend
          key={logging.key}
          pile={logging}
          sessionId={session && filmedDuring(session, logging.unlogged?.at ?? null) ? session.id : null}
          onLogged={(tickUuid) => void link(logging, tickUuid)}
          onClosed={() => setLogging(undefined)}
        />
      ) : null}
    </>
  );
}

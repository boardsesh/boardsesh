import { useCallback, useMemo, useState } from 'react';
import { getDatabaseHandle } from '../../db';
import { attachmentSession } from '../../lib/attempts/attachment-session';
import type { LoggedSend } from '../../lib/attempts/match-clips';
import { filmedDuring, type ReviewSession } from '../../lib/attempts/review-session';
import { mayBeLogged, savedPiles, videoOnClimb, type SavedPile, type SendBook } from '../../lib/attempts/saved-piles';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { LogSend } from './LogSend';

type Options = {
  archive: Archive;
  clips: readonly Attempt[];
  /** Without a film date there is no day to log a send on. */
  undated: ReadonlySet<string>;
  book: SendBook;
  session?: ReviewSession;
  onLogged?: (send: LoggedSend) => void;
};
type Logging = { pile: SavedPile; at: number };

/** The climbs of the videos that were just saved, and the log sheet for a send among them that no logbook has. */
export function useLogSaved({ archive, clips, undated, book, session, onLogged }: Options) {
  const [logged, setLogged] = useState<ReadonlySet<string>>(new Set());
  /** Logged since the save. The other videos of that climb are not offered again either. */
  const [sends, setSends] = useState<readonly LoggedSend[]>([]);
  const [logging, setLogging] = useState<Logging>();
  // A save goes on when its sheet is closed. Until it answers, the same send must not be saved again.
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  // Read from the climb each video is on now, because Change climb can move it to one that has a log.
  const piles = useMemo(() => {
    const now = { ...book, sends: [...book.sends, ...sends] };
    return savedPiles(clips, (clip) => undated.has(clip.id) || mayBeLogged(clip, clip.recordedAt, now));
  }, [clips, undated, book, sends]);
  const waiting = useMemo(() => (logging ? new Set([...saving, logging.pile.key]) : saving), [logging, saving]);
  // One sheet at a time: a second one would tear the first down while it closes.
  const log = useCallback((pile: SavedPile, at: number) => setLogging((now) => now ?? { pile, at }), []);
  const setIsSaving = ({ key }: SavedPile, isSaving: boolean) =>
    setSaving((before) => new Set(isSaving ? [...before, key] : [...before].filter((other) => other !== key)));

  const link = async ({ pile, at }: Logging, tickUuid: string | null) => {
    const { project, clips: filed } = pile;
    const linked = filed.map(({ id }) => id);
    // First, so the same send is never offered twice, whatever happens to the link.
    setLogged((before) => new Set([...before, ...filed.map(videoOnClimb)]));
    setSends((before) => [...before, { project, at }]);
    setIsSaving(pile, false);
    onLogged?.({ project, at });
    if (!tickUuid || tickUuid.startsWith('temp-') || !archive.current()) {
      return;
    }
    try {
      const sessionId = await attachmentSession(getDatabaseHandle(), archive.owner, project, filed, tickUuid);
      await archive.attach(linked, tickUuid, sessionId);
    } catch {
      // The log is in the logbook. Your videos can still attach the videos to it.
    }
  };

  return {
    piles,
    logged,
    /** Piles whose log is open or being saved. */
    waiting,
    log,
    sheet: logging ? (
      <LogSend
        key={logging.pile.key}
        archive={archive}
        project={logging.pile.project}
        at={logging.at}
        sessionId={session && filmedDuring(session, logging.at) ? session.id : null}
        onSaving={(isSaving) => setIsSaving(logging.pile, isSaving)}
        onLogged={(tickUuid) => void link(logging, tickUuid)}
        onClosed={() => setLogging(undefined)}
      />
    ) : null,
  };
}

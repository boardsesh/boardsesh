import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BackHandler } from 'react-native';
import { getDatabaseHandle } from '../../db';
import { attachmentSession } from '../../lib/attempts/attachment-session';
import { playableAttempts } from '../../lib/attempts/playable-attempts';
import type { ReviewClip } from '../../lib/attempts/review';
import { filmedDuring, type ReviewSession } from '../../lib/attempts/review-session';
import type { LoggedSend } from '../../lib/attempts/match-clips';
import { mayBeLogged, savedPiles, videoOnClimb, type SavedPile, type SendBook } from '../../lib/attempts/saved-piles';
import type { Attempt } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { LogSend } from './LogSend';
import { openAttempts } from './open-attempts';
import { useSavedPosts } from '../video-post/use-saved-posts';
import { ReviewSavedView } from './ReviewSavedView';

export type SavedReview = {
  ids: readonly string[];
  covers: readonly ReviewClip[];
  /** How many of them stay in the climber's photos. */
  linked: number;
  /** Without a film date there is no day to log a send on. */
  undated: ReadonlySet<string>;
  book: SendBook;
};
type Props = {
  bar?: ReactNode;
  onBack?: () => void;
  archive: Archive;
  saved: SavedReview;
  session?: ReviewSession;
  onLogged: (send: LoggedSend) => void;
};
type Logging = { pile: SavedPile; at: number };

const backingUp: readonly (string | undefined)[] = ['active', 'current', 'pending'];

/** Read back from the archive, so a climb or a log changed from here shows when the climber returns. */
function useSavedClips(archive: Archive, ids: readonly string[]) {
  const revision = useArchiveRevision();
  const [clips, setClips] = useState<readonly Attempt[]>([]);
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
      .catch(() => {});
    return () => {
      here = false;
    };
  }, [archive, ids, revision]);
  return clips;
}

/** What came of the save: every climb leads to its videos, and a send nobody logged can still be logged. */
export function ReviewSaved({ archive, saved, session, onLogged, bar, onBack }: Props) {
  const { ids, covers, linked: linkedCount, undated, book } = saved;
  const clips = useSavedClips(archive, ids);
  const posts = useSavedPosts(archive, clips);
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
  const { owner } = archive;
  const open = useCallback(
    ({ project }: SavedPile) => openAttempts({ ...project, tickUuid: null, sessionId: null }, owner),
    [owner],
  );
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
    onLogged({ project, at });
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

  const inBatch = !!posts.screen;
  useEffect(() => {
    if (inBatch || !onBack) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => back.remove();
  }, [inBatch, onBack]);

  if (posts.screen) {
    return posts.screen;
  }
  return (
    <>
      {bar}
      <ReviewSavedView
        postAction={posts.action}
        archive={archive}
        count={ids.length}
        linked={linkedCount}
        covers={covers}
        piles={piles}
        logged={logged}
        isBackedUp={backingUp.includes(archive.sync?.status)}
        waiting={waiting}
        onOpen={open}
        onLog={log}
      />
      {logging ? (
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
      ) : null}
    </>
  );
}

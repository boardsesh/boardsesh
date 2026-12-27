import { useCallback, useEffect, useMemo, useState } from 'react';
import { BackHandler } from 'react-native';
import { useIsFocused } from 'expo-router';
import { getDatabaseHandle } from '../../db';
import { attachmentSession } from '../../lib/attempts/attachment-session';
import type { ReviewClip } from '../../lib/attempts/review';
import { filmedDuring, type ReviewSession } from '../../lib/attempts/review-session';
import type { LoggedSend } from '../../lib/attempts/match-clips';
import { mayBeLogged, savedPiles, videoOnClimb, type SavedPile, type SendBook } from '../../lib/attempts/saved-piles';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { LogSend } from './LogSend';
import { openAttempts } from './open-attempts';
import { PostSaved } from '../video-post/PostSaved';
import { ReviewSavedView } from './ReviewSavedView';
import { useSavedClips } from './use-saved-clips';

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
  onBack?: () => void;
  archive: Archive;
  saved: SavedReview;
  /** How many videos of the review still wait for a climb or a label. */
  left?: number;
  session?: ReviewSession;
  onLogged: (send: LoggedSend) => void;
};
type Logging = { pile: SavedPile; at: number };

const NO_CLIPS: readonly Attempt[] = [];
const backingUp: readonly (string | undefined)[] = ['active', 'current', 'pending'];

/** What came of the save: every climb leads to its videos, and a send nobody logged can still be logged. */
export function ReviewSaved({ archive, saved, left = 0, session, onLogged, onBack }: Props) {
  const { ids, covers, linked: linkedCount, undated, book } = saved;
  const clips = useSavedClips(archive, ids) ?? NO_CLIPS;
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
      // The log is in the logbook. Your videos can still attach the videos to it.
    }
  };

  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused || !onBack) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => back.remove();
  }, [isFocused, onBack]);

  return (
    <>
      <ReviewSavedView
        postAction={<PostSaved archive={archive} clips={clips} />}
        archive={archive}
        count={ids.length}
        left={left}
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

import { useCallback, useEffect } from 'react';
import { BackHandler } from 'react-native';
import { useIsFocused } from 'expo-router';
import type { LoggedSend } from '../../lib/attempts/match-clips';
import type { ReviewClip } from '../../lib/attempts/review';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { SavedPile, SendBook } from '../../lib/attempts/saved-piles';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { openAttempts } from './open-attempts';
import { PostSaved } from '../video-post/PostSaved';
import { ReviewSavedView } from './ReviewSavedView';
import { useLogSaved } from './use-log-saved';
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

const NO_CLIPS: readonly Attempt[] = [];
const backingUp: readonly (string | undefined)[] = ['active', 'current', 'pending'];

/** What came of the save: every climb leads to its videos, and a send nobody logged can still be logged. */
export function ReviewSaved({ archive, saved, left = 0, session, onLogged, onBack }: Props) {
  const { ids, covers, linked: linkedCount, undated, book } = saved;
  const clips = useSavedClips(archive, ids) ?? NO_CLIPS;
  const { piles, logged, waiting, log, sheet } = useLogSaved({ archive, clips, undated, book, session, onLogged });
  const { owner } = archive;
  const open = useCallback(
    ({ project }: SavedPile) => openAttempts({ ...project, tickUuid: null, sessionId: null }, owner),
    [owner],
  );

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
      {sheet}
    </>
  );
}

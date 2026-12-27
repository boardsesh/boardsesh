import { useCallback, useEffect, useMemo, type RefObject } from 'react';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive } from '../../lib/attempts/use-archive';
import { AttemptsEnd } from './EndPage';
import type { AttemptsToWatch, VideoToWatch } from './open-video';
import { PagedAttempt } from './PagedAttempt';
import type { LiveList } from './use-video-list';
import { VideoPager, type AttemptTurn, type EndTurns } from './VideoPager';
import type { ReadPlace } from './WatchPlayer';

type AttemptVideosProps = { toWatch: AttemptsToWatch; generation: number; onClose: () => void };

const renderEnd = (end: EndTurns) => <AttemptsEnd {...end} />;

/** The videos of one log, or of My attempts: what is posted, then what only this climber has, then the last page. */
export default function AttemptVideos({ toWatch, generation, onClose }: AttemptVideosProps) {
  const { owner, posted, attempts, seeAttempts, leaveClimb, attemptsOfLog } = toWatch;
  const archive = useArchive();
  const theirs = archive?.owner === owner ? archive : null;
  const isGone = theirs === null;
  useEffect(() => {
    if (isGone) {
      onClose();
    }
  }, [isGone, onClose]);

  const opened = useMemo<VideoToWatch | null>(
    () => (posted[0] ? { video: posted[0], leaveClimb, attemptsOfLog } : null),
    [posted, leaveClimb, attemptsOfLog],
  );
  const list = useMemo<LiveList>(() => ({ videos: posted, rest: 'all', loadMore: null, tryAgain: () => {} }), [posted]);
  const render = useCallback(
    (attempt: Attempt, place: RefObject<ReadPlace>, turn: AttemptTurn) =>
      theirs && (
        <PagedAttempt
          {...turn}
          attempt={attempt}
          archive={theirs}
          seeAttempts={seeAttempts}
          place={place}
          onClose={onClose}
        />
      ),
    [theirs, seeAttempts, onClose],
  );
  const saved = useMemo(() => ({ attempts, render }), [attempts, render]);
  return theirs ? (
    <VideoPager
      opened={opened}
      generation={generation}
      list={list}
      saved={saved}
      renderEnd={renderEnd}
      onClose={onClose}
    />
  ) : null;
}

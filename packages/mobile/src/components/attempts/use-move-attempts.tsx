import { useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { moveAttempts } from '../../lib/attempts/move-attempts';
import { projectKey } from '../../lib/attempts/review-groups';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { isPostGone } from '../climb-videos/use-post-fates';
import { MoveAttempts } from './MoveAttempts';
import type { Run } from './use-one-at-a-time';

type Moving = {
  archive: Archive;
  run: Run;
  busy: boolean;
  /** `words`: how many went where. */
  onMoved: (words: string) => void;
};

/** Change climb: which one, as a page of its own, and then these videos and no others go there. */
export function useMoveAttempts({ archive, run, busy, onMoved }: Moving): {
  /** The videos stay the ones they are now, whatever is chosen behind the page. */
  start: (clips: readonly Attempt[]) => void;
  isOpen: boolean;
  page: ReactNode;
} {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const [moving, setMoving] = useState<readonly Attempt[]>();
  const start = useCallback(
    (clips: readonly Attempt[]) => setMoving([...clips].sort((left, right) => left.recordedAt - right.recordedAt)),
    [],
  );
  const stop = useCallback(() => setMoving(undefined), []);
  const move = (to: AttemptProject) => {
    if (!moving || moving.every((clip) => projectKey(clip) === projectKey(to))) {
      return stop();
    }
    const ids = moving.map(({ id }) => id);
    void run(async () => {
      try {
        await moveAttempts(archive, ids, to, isPostGone);
        const name = to.climbName || session('detail.unknownClimb');
        onMoved(t('attempts.moved', { count: ids.length, name }));
      } finally {
        stop();
      }
    }, t('attempts.changeFailed'));
  };
  return {
    start,
    isOpen: moving !== undefined,
    page: moving ? <MoveAttempts archive={archive} clips={moving} busy={busy} onMove={move} onClose={stop} /> : null,
  };
}

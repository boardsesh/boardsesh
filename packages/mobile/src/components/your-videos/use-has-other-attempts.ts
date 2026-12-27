import { useEffect, useState } from 'react';
import { isWithinReach, type Attempt } from '../../lib/attempts/types';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';

/** Enough to find one that plays. */
const A_FEW = 20;

/** One that can go next to `other`. */
export const canBeCompared = ({ sync }: Archive, clip: Attempt, other: Pick<Attempt, 'id'>) =>
  clip.id !== other.id && isWithinReach(clip, sync?.enabled === true);

/** Whether there is another one of theirs to put next to this one. Asks nobody but the phone. */
export function useHasOtherAttempts(archive: Archive, attempt: Attempt, isWanted: boolean): boolean {
  const [foundFor, setFoundFor] = useState<string | null>(null);
  const revision = useArchiveRevision();
  const { id, boardName, climbUuid } = attempt;
  const key = [id, boardName, climbUuid].join(' ');
  useEffect(() => {
    if (!isWanted) {
      return;
    }
    let isLatest = true;
    archive.list({ boardName, climbUuid, limit: A_FEW, offset: 0 }).then(
      (clips) => {
        if (isLatest && archive.current()) {
          setFoundFor(clips.some((clip) => canBeCompared(archive, clip, { id })) ? key : null);
        }
      },
      () => {},
    );
    return () => {
      isLatest = false;
    };
  }, [archive, id, boardName, climbUuid, key, isWanted, revision]);
  return isWanted && foundFor === key;
}

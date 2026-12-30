import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReviewClip } from '../../lib/attempts/review';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';

/**
 * The videos that wait in review, null until they were read. While an answer is being written the list on screen is
 * ahead of the library, so nothing is read then: `hold` says so, and the function that it returns reads again.
 */
export function useWaitingClips(archive: Archive) {
  const revision = useArchiveRevision();
  const [clips, setClips] = useState<readonly ReviewClip[] | null>(null);
  const latest = useRef<readonly ReviewClip[]>([]);
  const held = useRef(0);
  const reading = useRef(0);
  const show = useCallback((next: readonly ReviewClip[]) => {
    latest.current = next;
    setClips(next);
  }, []);
  const load = useCallback(async () => {
    reading.current += 1;
    const mine = reading.current;
    const found = await archive.reviewClips().catch(() => null);
    if (mine === reading.current && !held.current && archive.current()) {
      show(found ?? latest.current);
    }
  }, [archive, show]);
  useEffect(() => {
    void load();
  }, [load, revision]);
  const hold = useCallback(() => {
    held.current += 1;
    // Whatever is being read now is from before the answer.
    reading.current += 1;
    return () => {
      held.current -= 1;
      return held.current ? Promise.resolve() : load();
    };
  }, [load]);
  return { clips, latest, show, hold };
}

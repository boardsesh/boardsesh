import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildTimeline,
  clashesWith,
  settleMove,
  type LinedUpMove,
  type SideTimes,
  type Timeline,
} from '@boardsesh/video-compare';

/** The clock the step's scrubber runs on. `dots` are the lined-up moves on it, one for each. */
export type LineUpCourse = { timeline: Timeline; dots: readonly number[] };

type CourseInput = {
  seconds: SideTimes;
  moves: readonly LinedUpMove[];
  /** The clock of only those moves. */
  timeline: Timeline;
  /** A spot the climber matched by hand and has not lined up yet. */
  corrected: LinedUpMove | null;
};

/**
 * Both videos on one clock while lining up. A spot that was matched by hand
 * counts right away: scrubbing on from it keeps the two together, also when the
 * climber forgot to line it up. It lasts until they line up, remove, undo or tap a move.
 */
export function useLineUpCourse({ seconds, moves, timeline, corrected }: CourseInput) {
  const [kept, setKept] = useState<LinedUpMove | null>(null);
  useEffect(() => {
    if (corrected) {
      setKept(clashesWith(moves, corrected).length === 0 ? corrected : null);
    }
  }, [corrected, moves]);
  /** Whichever it is, or only the one with this id. */
  const forget = useCallback((id?: string) => setKept((last) => (id && last?.id !== id ? last : null)), []);
  const course = useMemo<LineUpCourse>(() => {
    if (!kept) {
      return { timeline, dots: timeline.dots };
    }
    const { moves: withKept } = settleMove(moves, kept);
    const shifted = buildTimeline({ seconds, moves: withKept });
    return { timeline: shifted, dots: shifted.dots.filter((_, index) => withKept[index] !== kept) };
  }, [kept, moves, seconds, timeline]);
  return { course, kept, forget };
}

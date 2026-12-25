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
 * climber forgot to line it up.
 */
export function useLineUpCourse({ seconds, moves, timeline, corrected }: CourseInput) {
  const [kept, setKept] = useState<LinedUpMove | null>(null);
  useEffect(() => {
    if (corrected) {
      setKept(clashesWith(moves, corrected).length === 0 ? corrected : null);
    }
  }, [corrected, moves]);
  /** All of it, or only when it is this one. */
  const forget = useCallback((id?: string) => setKept((last) => (id && last?.id !== id ? last : null)), []);
  // Other moves can have been lined up or have come back since.
  const fits = kept !== null && !moves.some(({ id }) => id === kept.id) && clashesWith(moves, kept).length === 0;
  const loose = fits ? kept : null;
  const course = useMemo<LineUpCourse>(() => {
    if (!loose) {
      return { timeline, dots: timeline.dots };
    }
    const { moves: withKept } = settleMove(moves, loose);
    const shifted = buildTimeline({ seconds, moves: withKept });
    return { timeline: shifted, dots: shifted.dots.filter((_, index) => withKept[index] !== loose) };
  }, [loose, moves, seconds, timeline]);
  return { course, kept: loose, forget };
}

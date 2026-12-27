import { useEffect, useState } from 'react';
import { arrivalMoment, type ArrivalMoment } from '../../lib/attempts/arrival';
import type { ImportJob } from '../../lib/attempts/import-job-state';

/** Longer than this, and the videos show while the logbook is still being read. */
export const longestHoldMs = 2_000;

type Arriving = {
  job: ImportJob | null;
  count: number;
  isOpening: boolean;
  isLoaded: boolean;
  hasError: boolean;
  /** The logbook is still being read. */
  isMatching: boolean;
};
export type Arrival = {
  /** Null once the list is up. It never goes back to waiting while there are videos in it. */
  moment: ArrivalMoment | null;
  /** The list is up before the logbook answered, so no row says what it is yet. */
  isReading: boolean;
};

/** Holds the list back until it can be drawn once. */
export function useArrival({ job, count, isOpening, isLoaded, hasError, isMatching }: Arriving): Arrival {
  const [picked, setPicked] = useState(0);
  const [isLate, setIsLate] = useState(false);
  const [hasRead, setHasRead] = useState(false);
  const [isUp, setIsUp] = useState(false);
  const isIn = count > 0 && !isOpening;

  // Kept while drawing, so no frame in between shows the step before.
  if (isOpening && job?.total && job.total !== picked) {
    setPicked(job.total);
  } else if (!isOpening && picked) {
    setPicked(0);
  }
  if (isIn && !isMatching && !hasRead) {
    setHasRead(true);
  }
  const isDue = isIn && (!isMatching || isLate);
  if (isDue && !isUp) {
    setIsUp(true);
  }
  // Nothing is left to keep still, so the next videos arrive like the first ones did.
  if (!count && (isUp || hasRead || isLate)) {
    setIsUp(false);
    setHasRead(false);
    setIsLate(false);
  }

  const isHeld = isIn && !isDue && !isUp;
  useEffect(() => {
    if (!isHeld) {
      return;
    }
    const cap = setTimeout(() => setIsLate(true), longestHoldMs);
    return () => clearTimeout(cap);
  }, [isHeld]);

  const isShown = count > 0 && (isUp || isDue);
  return {
    moment: isShown ? null : arrivalMoment({ job, count, picked, isOpening, isLoaded, hasError }),
    isReading: isShown && isMatching && !hasRead,
  };
}

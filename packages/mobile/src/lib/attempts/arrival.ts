import type { ImportJob } from './import-job-state';
import type { ReadClip } from './review-groups';

/** What the screen waits for between Continue and the settled list. */
export type ArrivalMoment =
  /** Photos is not opening yet. The intro may still come first, so nothing is said. */
  | { step: 'starting' }
  | { step: 'opening' }
  /** The picker closed with this many videos. */
  | { step: 'getting'; count: number }
  /** They are here, and the logbook is still being read. Null before the first look at what is here. */
  | { step: 'matching'; count: number | null };

type Arriving = {
  job: Pick<ImportJob, 'phase' | 'total'> | null;
  /** Videos in the list. */
  count: number;
  /** How many the picker of this visit closed with. Its job is gone before the list has read them. */
  picked: number;
  /** From the tap on Import until the picker is done and its videos are read. */
  isOpening: boolean;
  isLoaded: boolean;
  hasError: boolean;
};

/** Null when nothing is on its way: the list has something to show, or something went wrong. */
export function arrivalMoment(arriving: Arriving): ArrivalMoment | null {
  const { job, count, picked, isOpening, isLoaded, hasError } = arriving;
  const isRunning = job !== null && job.phase !== 'done';
  if (isOpening || (isRunning && !count)) {
    const total = (isRunning && job.total) || picked;
    if (total) {
      return { step: 'getting', count: total };
    }
    return { step: isRunning ? 'opening' : 'starting' };
  }
  if (count) {
    return { step: 'matching', count: isRunning ? Math.max(count, job.total) : count };
  }
  if (job || hasError) {
    return null;
  }
  return isLoaded ? { step: 'starting' } : { step: 'matching', count: null };
}

/** The one line over the list, which is also the reason when Save is off. */
export type ReviewStatus =
  | { kind: 'reading' }
  | { kind: 'nothing' }
  | { kind: 'some'; ready: number; total: number; rest: number }
  | { kind: 'all'; total: number }
  /** Every file is gone, so there is nothing to answer. */
  | { kind: 'gone'; total: number };

type Looking = {
  readings: readonly Pick<ReadClip, 'clip' | 'isReady'>[];
  isReading: boolean;
};

export function reviewStatus({ readings, isReading }: Looking): ReviewStatus {
  if (isReading) {
    return { kind: 'reading' };
  }
  const total = readings.filter(({ clip }) => !clip.missing).length;
  const ready = readings.filter(({ isReady }) => isReady).length;
  if (!total) {
    return { kind: 'gone', total: readings.length };
  }
  if (!ready) {
    return { kind: 'nothing' };
  }
  return ready < total ? { kind: 'some', ready, total, rest: total - ready } : { kind: 'all', total };
}

/** How many videos of an import still have to land. Only copies take a while: links are all in at once. */
export const comingIn = (job: Pick<ImportJob, 'phase' | 'slots'> | null) =>
  job?.phase === 'importing' ? job.slots.filter(({ state }) => state !== 'failed').length : 0;

/** Copies have a row of their own for as long as they come in, because it has Stop. So does an import that ended. */
export const needsImportRow = (job: Pick<ImportJob, 'phase' | 'slots'>) => job.phase === 'done' || comingIn(job) > 0;

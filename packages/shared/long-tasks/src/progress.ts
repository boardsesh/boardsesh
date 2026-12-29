import type { Progress, TaskState } from './types';

/** The one number a task shows. */
export type ProgressNumber =
  /** "3 of 12" */
  | { readonly kind: 'count'; readonly done: number; readonly total: number }
  /** "42%" */
  | { readonly kind: 'percent'; readonly percent: number }
  /** Nothing to say yet: a moving segment and the phase's words, never a made-up percent. */
  | { readonly kind: 'none' };

const NO_NUMBER: ProgressNumber = { kind: 'none' };

/** Keeps a product such as 0.29 × 100 = 28.999… from losing a whole percent to the floor. */
const ROUNDING_SLACK = 1e-9;

/** From 0 to 1. Anything that isn't a finite number counts as 0. */
export function clampFraction(fraction: number): number {
  return Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
}

/** Whole percent, rounded down: 99.9% is 99%. */
export function floorPercent(fraction: number): number {
  return Math.floor(clampFraction(fraction) * 100 + ROUNDING_SLACK);
}

const shareOf = (weight: number) => (Number.isFinite(weight) ? Math.max(0, weight) : 0);

function phasesFraction({ phases, current, phaseFraction }: Extract<Progress, { type: 'phases' }>): number | null {
  let whole = 0;
  let behind = 0;
  phases.forEach(({ weight }, index) => {
    whole += shareOf(weight);
    behind += index < current ? shareOf(weight) : 0;
  });
  if (whole === 0) {
    return null;
  }
  const working = phases[current];
  if (working && phaseFraction !== null) {
    return clampFraction((behind + shareOf(working.weight) * clampFraction(phaseFraction)) / whole);
  }
  // The phase at work can't say how far it is, so only the ones behind it count. With none behind it, nothing is
  // known: 0 would be an empty track that stands still.
  return behind === 0 ? null : clampFraction(behind / whole);
}

/** How far a task is, from 0 to 1. Null when it can't say. */
export function progressFraction(progress: Progress): number | null {
  switch (progress.type) {
    case 'unknown':
      return null;
    case 'fraction':
      return Number.isFinite(progress.fraction) ? clampFraction(progress.fraction) : null;
    case 'units':
      return Number.isFinite(progress.total) && progress.total > 0 && Number.isFinite(progress.done)
        ? clampFraction(progress.done / progress.total)
        : null;
    case 'phases':
      return phasesFraction(progress);
  }
}

/**
 * Things a climber can count are a count, anything else a percent. The percent rounds down and stops at 99 until
 * `state` says the task is done.
 */
export function progressNumber(progress: Progress, state?: TaskState): ProgressNumber {
  const fraction = progressFraction(progress);
  if (fraction === null) {
    return NO_NUMBER;
  }
  if (progress.type === 'units' && progress.unit !== 'bytes') {
    const total = Math.floor(progress.total);
    return { kind: 'count', done: Math.min(total, Math.max(0, Math.floor(progress.done))), total };
  }
  return { kind: 'percent', percent: state?.is === 'done' ? 100 : Math.min(99, floorPercent(fraction)) };
}

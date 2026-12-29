import { floorPercent, progressFraction, progressNumber } from './progress';
import type { Progress, TaskRecord } from './types';

const isObject = (candidate: unknown): candidate is Record<string, unknown> =>
  typeof candidate === 'object' && candidate !== null;

/** Whether two pieces of plain data say the same. A key set to undefined is the same as no key. */
export function isSameData(first: unknown, second: unknown): boolean {
  if (Object.is(first, second)) {
    return true;
  }
  if (!isObject(first) || !isObject(second) || Array.isArray(first) !== Array.isArray(second)) {
    return false;
  }
  const keys = new Set([...Object.keys(first), ...Object.keys(second)]);
  return [...keys].every((key) => isSameData(first[key], second[key]));
}

/** Whether two progresses look the same: the same whole percent, count and phase. */
function looksSame(first: Progress, second: Progress): boolean {
  if (first.type !== second.type) {
    return false;
  }
  if (first.type === 'units' && second.type === 'units' && first.unit !== second.unit) {
    return false;
  }
  if (first.type === 'phases' && second.type === 'phases') {
    const isSamePhase = first.current === second.current && isSameData(first.phases, second.phases);
    if (!isSamePhase || (first.phaseFraction === null) !== (second.phaseFraction === null)) {
      return false;
    }
  }
  const firstFraction = progressFraction(first);
  const secondFraction = progressFraction(second);
  if (firstFraction === null || secondFraction === null) {
    return firstFraction === secondFraction;
  }
  return (
    floorPercent(firstFraction) === floorPercent(secondFraction) &&
    isSameData(progressNumber(first), progressNumber(second))
  );
}

/** Whether a new record changes nothing anyone can see. When it was updated is not something to see. */
export function isSameTask(before: TaskRecord, after: TaskRecord): boolean {
  const { progress: progressBefore, updatedAt: _updatedBefore, ...restBefore } = before;
  const { progress: progressAfter, updatedAt: _updatedAfter, ...restAfter } = after;
  return looksSame(progressBefore, progressAfter) && isSameData(restBefore, restAfter);
}

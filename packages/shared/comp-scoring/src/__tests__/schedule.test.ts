import { describe, expect, it } from 'vitest';
import { DEFAULT_CATEGORY_DURATION_MS, estimateCategorySchedule, type CategoryScheduleInput } from '../schedule';

const MINUTE = 60 * 1000;
/** 14:00 on the comp day, as minutes from an arbitrary epoch. */
const T14 = 14 * 60 * MINUTE;
const at = (hours: number, minutes = 0) => (hours * 60 + minutes) * MINUTE;

function category(categoryId: string, overrides: Partial<CategoryScheduleInput> = {}): CategoryScheduleInput {
  return { categoryId, plannedStartAt: null, startedAt: null, finishedAt: null, ...overrides };
}

/** Three hourly categories planned for 14:00, 15:00 and 16:00. */
function threeHourly(overrides: Array<Partial<CategoryScheduleInput>> = []): CategoryScheduleInput[] {
  return ['a', 'b', 'c'].map((id, index) => category(id, { plannedStartAt: at(14 + index), ...overrides[index] }));
}

function starts(estimates: ReturnType<typeof estimateCategorySchedule>): Array<number | null> {
  return estimates.map((estimate) => estimate.startAt);
}

describe('estimateCategorySchedule', () => {
  it('keeps planned times while everything is on time', () => {
    expect(starts(estimateCategorySchedule(threeHourly(), { now: at(13) }))).toEqual([T14, at(15), at(16)]);
  });

  it('pushes every later category back when one starts late', () => {
    const late = threeHourly([{ startedAt: at(14, 20) }]);
    const estimates = estimateCategorySchedule(late, { now: at(14, 30) });
    expect(starts(estimates)).toEqual([at(14, 20), at(15, 20), at(16, 20)]);
    expect(estimates[0]).toMatchObject({ startIsActual: true, finishIsActual: false, finishAt: at(15, 20) });
  });

  it('pulls the next one forward to the planned time, not before, when one finishes early', () => {
    const early = threeHourly([{ startedAt: T14, finishedAt: at(14, 40) }]);
    expect(starts(estimateCategorySchedule(early, { now: at(14, 45) }))).toEqual([T14, at(15), at(16)]);
  });

  it('follows an actual finish that ran long', () => {
    const long = threeHourly([{ startedAt: T14, finishedAt: at(15, 25) }]);
    expect(starts(estimateCategorySchedule(long, { now: at(15, 26) }))).toEqual([T14, at(15, 26), at(16, 26)]);
  });

  it('expects a category running over to finish no earlier than now', () => {
    const over = threeHourly([{ startedAt: T14 }]);
    const estimates = estimateCategorySchedule(over, { now: at(15, 10) });
    expect(estimates[0].finishAt).toBe(at(15, 10));
    expect(starts(estimates).slice(1)).toEqual([at(15, 10), at(16, 10)]);
  });

  it('never estimates a start in the past for a category not yet started', () => {
    const estimates = estimateCategorySchedule(threeHourly(), { now: at(14, 5) });
    expect(estimates[0]).toMatchObject({ startAt: at(14, 5), startIsActual: false });
  });

  it('adds the changeover between categories and takes it out of the planned slot', () => {
    const late = threeHourly([{ startedAt: at(14, 30) }]);
    const estimates = estimateCategorySchedule(late, { now: at(14, 30), changeoverMs: 10 * MINUTE });
    expect(estimates[0].finishAt).toBe(at(15, 20));
    expect(starts(estimates)).toEqual([at(14, 30), at(15, 30), at(16, 30)]);
  });

  it('uses an expected length over the planned gap, and the default for the last category', () => {
    const categories = [
      category('a', { plannedStartAt: T14, expectedDurationMs: 90 * MINUTE }),
      category('b', { plannedStartAt: at(15) }),
    ];
    const estimates = estimateCategorySchedule(categories, { now: at(13) });
    expect(starts(estimates)).toEqual([T14, at(15, 30)]);
    expect(estimates[1].finishAt).toBe(at(15, 30) + DEFAULT_CATEGORY_DURATION_MS);
    const custom = estimateCategorySchedule(categories, { now: at(13), defaultDurationMs: 45 * MINUTE });
    expect(custom[1].finishAt).toBe(at(16, 15));
  });

  it('follows the previous category when there is no planned start, and is unknown with neither', () => {
    const categories = [category('a'), category('b', { plannedStartAt: T14 }), category('c')];
    const estimates = estimateCategorySchedule(categories, { now: at(13) });
    expect(starts(estimates)).toEqual([null, T14, at(15)]);
    expect(estimates[0].finishAt).toBeNull();
  });
});

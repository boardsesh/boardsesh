import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import {
  EVERYTHING,
  FILTER_FROM,
  filterChoices,
  filterLabel,
  filterQuery,
  fitsFilter,
  isFilterShown,
  startingFilter,
} from '../library-filter';

const t = ((key: string, fields?: { angle?: number }) =>
  fields?.angle === undefined ? key : `${fields.angle}°`) as unknown as TFunction<'video'>;
const { id: _id, ...project } = saved('any', { tickUuid: 'log-1' });

describe('whether there is a filter', () => {
  it('waits for 8 videos, or for a second angle', () => {
    expect(isFilterShown({ count: FILTER_FROM - 1, angles: [40] })).toBe(false);
    expect(isFilterShown({ count: FILTER_FROM, angles: [40] })).toBe(true);
    expect(isFilterShown({ count: 2, angles: [40, 45] })).toBe(true);
    expect(isFilterShown({ count: 0, angles: [] })).toBe(false);
  });
  it('is always there after a log, unless its climb has nothing at all', () => {
    expect(isFilterShown({ count: 1, angles: [40] }, startingFilter(project), true)).toBe(true);
    expect(isFilterShown({ count: 1, angles: [40] }, EVERYTHING, true)).toBe(true);
    expect(isFilterShown({ count: 0, angles: [] }, startingFilter(project), true)).toBe(false);
  });
  it('starts with the log they came from, and with everything without one', () => {
    expect(startingFilter(project)).toEqual({ ...EVERYTHING, isThisLog: true });
    expect(startingFilter({ ...project, tickUuid: null })).toEqual(EVERYTHING);
    expect(startingFilter(null)).toEqual(EVERYTHING);
  });
  it('never takes away one that is on, or nobody could turn it off', () => {
    const extent = { count: 1, angles: [40] };
    expect(isFilterShown(extent, { ...EVERYTHING, show: 'sends' })).toBe(true);
    expect(isFilterShown(extent, { ...EVERYTHING, angle: 40 })).toBe(true);
  });
});

describe('what it says and offers', () => {
  const labels = (angles: number[], hasLog = false, filter = EVERYTHING) =>
    filterChoices(t, filter, angles, hasLog).map(({ label }) => label);
  const results = ['yours.filterAll', 'yours.sends', 'yours.attempts', 'attempts.shared'];

  it('says All videos, or everything that is on', () => {
    expect(filterLabel(t, EVERYTHING)).toBe('yours.filterAll');
    expect(filterLabel(t, { show: 'sends', angle: 40, isThisLog: false })).toBe('yours.sends · 40°');
    expect(filterLabel(t, { show: 'all', angle: null, isThisLog: true })).toBe('yours.filterThisLog');
  });
  it('has angles only from the second one on, and the log only when they came from one', () => {
    expect(labels([40])).toEqual(results);
    expect(labels([40, 45])).toEqual([...results, 'yours.filterAngles', '40°', '45°']);
    expect(labels([40], true)).toEqual([...results, 'yours.filterThisLog']);
  });
  it('still says the angle that is on when its last video is gone', () =>
    expect(labels([40], false, { ...EVERYTHING, angle: 45 })).toContain('45°'));
  it('changes one thing at a time', () => {
    const choices = filterChoices(t, { show: 'sends', angle: 45, isThisLog: false }, [40, 45], true);
    expect(choices.filter(({ selected }) => selected).map(({ label }) => label)).toEqual(['yours.sends', '45°']);
    expect(choices[0].next).toEqual({ show: 'all', angle: 45, isThisLog: false });
    expect(choices.at(-1)?.next).toEqual({ show: 'sends', angle: 45, isThisLog: true });
  });
});

describe('what it asks the library', () => {
  it('stays with the climb, and with the log only when asked', () => {
    const onClimb = { boardName: project.boardName, climbUuid: project.climbUuid };
    expect(filterQuery(project, EVERYTHING)).toEqual(onClimb);
    expect(filterQuery(project, { show: 'sends', angle: 20, isThisLog: true })).toEqual({
      ...onClimb,
      tickUuid: 'log-1',
      angle: 20,
      outcome: 'send',
    });
  });
  it('asks about every climb without one', () => {
    expect(filterQuery(null, EVERYTHING)).toEqual({});
    expect(filterQuery(null, { ...EVERYTHING, show: 'posted' })).toEqual({ hasPost: true });
  });
  it('knows which result belongs in the list', () => {
    const fits = (show: 'all' | 'sends' | 'attempts') =>
      (['send', 'try'] as const).map((outcome) => fitsFilter({ ...EVERYTHING, show }, { outcome }));
    expect([fits('all'), fits('sends'), fits('attempts')]).toEqual([
      [true, true],
      [true, false],
      [false, true],
    ]);
  });
});

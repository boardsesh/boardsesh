import { describe, expect, it } from 'vitest';
import { startHereFor, type GymStartHereInput, type GymStartRow } from '../gym-start-here';

const HOURS = 'Mon-Fri 10-22';

function rows(overrides: Partial<Omit<GymStartHereInput, 'gym'>> & { gym?: Partial<GymStartHereInput['gym']> } = {}) {
  const { gym, ...input } = overrides;
  return startHereFor({
    gym: { hours: null, canEdit: true, isPublic: true, slug: 'crux', ...gym },
    isStaff: true,
    canEditPicks: true,
    pickCount: 0,
    ...input,
  });
}

describe('startHereFor', () => {
  // `null` is a count the read has not answered yet, or one that failed.
  it.each<[string, string | null, number | null, boolean, readonly GymStartRow[]]>([
    ['no hours, no picks', null, 0, true, ['boards', 'hours', 'picks', 'poster', 'tv']],
    ['no hours, count unknown', null, null, true, ['boards', 'hours', 'poster', 'tv']],
    ['no hours, a pick', null, 1, true, ['boards', 'hours', 'poster', 'tv']],
    ['hours, no picks', HOURS, 0, true, ['boards', 'picks', 'poster', 'tv']],
    ['hours, count unknown', HOURS, null, true, []],
    ['hours, a pick', HOURS, 1, true, []],
    ['no hours, no picks, editor closed', null, 0, false, ['boards', 'hours', 'poster', 'tv']],
    ['no hours, a pick, editor closed', null, 1, false, ['boards', 'hours', 'poster', 'tv']],
    ['hours, no picks, editor closed', HOURS, 0, false, []],
    ['hours, count unknown, editor closed', HOURS, null, false, []],
    ['hours, a pick, editor closed', HOURS, 1, false, []],
  ])('%s', (_label, hours, pickCount, canEditPicks, expected) => {
    expect(rows({ gym: { hours }, pickCount, canEditPicks })).toEqual(expected);
  });

  it('reads blank hours as none', () => {
    expect(rows({ gym: { hours: '  ' }, pickCount: 3 })).toContain('hours');
  });

  it.each([
    ['a private gym', { isPublic: false }],
    ['a gym with no web address', { slug: null }],
  ])('leaves the poster off %s: nobody else could open the page', (_label, gym) => {
    expect(rows({ gym })).toEqual(['boards', 'hours', 'picks', 'tv']);
  });

  it('gives staff who cannot edit the gym only what they can do', () => {
    expect(rows({ gym: { canEdit: false } })).toEqual(['boards', 'tv']);
    expect(rows({ gym: { canEdit: false, hours: HOURS } })).toEqual([]);
  });

  it('shows nothing to anyone who is not staff', () => {
    expect(rows({ isStaff: false })).toEqual([]);
  });
});

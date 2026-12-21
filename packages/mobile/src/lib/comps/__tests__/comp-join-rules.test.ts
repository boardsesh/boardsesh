import { describe, expect, it } from 'vitest';
import type { Comp } from '@boardsesh/graphql/operations';
import { STORY_COMP_LIVE, STORY_COMP_UPCOMING, STORY_MY_ENTRY } from '../../../dev/fixtures/comp-live';
import { canLeaveEntry, firstDivisionUuid, joinableCategories } from '../comp-join-rules';

type CategoryStatus = Comp['categories'][number]['status'];

function withCategory(comp: Comp, status: CategoryStatus, compStatus: Comp['status'] = comp.status): Comp {
  return { ...comp, status: compStatus, categories: comp.categories.map((category) => ({ ...category, status })) };
}

const scheduled = STORY_COMP_UPCOMING.comp;

describe('joinableCategories', () => {
  it('offers categories that have not started in a scheduled or live comp', () => {
    expect(joinableCategories(scheduled, []).map((category) => category.status)).toEqual(['ready']);
    expect(joinableCategories(withCategory(scheduled, 'draft', 'live'), [])).toHaveLength(1);
  });

  it.each(['live', 'paused', 'finished'] as const)('leaves out a %s category', (status) => {
    expect(joinableCategories(withCategory(scheduled, status), [])).toEqual([]);
  });

  it.each(['draft', 'finished', 'cancelled'] as const)('offers nothing in a %s comp', (compStatus) => {
    expect(joinableCategories(withCategory(scheduled, 'ready', compStatus), [])).toEqual([]);
  });

  it('leaves out a category the climber is already in, and offers nothing without a comp', () => {
    expect(joinableCategories(scheduled, [STORY_MY_ENTRY])).toEqual([]);
    expect(joinableCategories(null, [])).toEqual([]);
  });

  it('keeps the comp order', () => {
    const [open] = scheduled.categories;
    const comp: Comp = {
      ...scheduled,
      categories: [
        { ...open, uuid: 'second', position: 2 },
        { ...open, uuid: 'first', position: 1 },
      ],
    };
    expect(joinableCategories(comp, []).map((category) => category.uuid)).toEqual(['first', 'second']);
  });
});

describe('canLeaveEntry', () => {
  it('lets a climber leave until their category starts', () => {
    expect(canLeaveEntry(scheduled, STORY_MY_ENTRY)).toBe(true);
    expect(canLeaveEntry(STORY_COMP_LIVE.comp, STORY_MY_ENTRY)).toBe(false);
    expect(canLeaveEntry(null, STORY_MY_ENTRY)).toBe(false);
    expect(canLeaveEntry(scheduled, { ...STORY_MY_ENTRY, categoryUuid: 'gone' })).toBe(false);
  });
});

describe('firstDivisionUuid', () => {
  it('starts on the first division in order', () => {
    const [open] = scheduled.categories;
    const reversed = { ...open, divisions: [...open.divisions].reverse() };
    expect(firstDivisionUuid(reversed)).toBe([...open.divisions].sort((a, b) => a.position - b.position)[0].uuid);
    expect(firstDivisionUuid({ ...open, divisions: [] })).toBeNull();
    expect(firstDivisionUuid(undefined)).toBeNull();
  });
});

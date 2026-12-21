import { describe, expect, it } from 'vitest';
import type { CompSummary } from '@boardsesh/graphql/operations/comps';
import {
  categoryReadinessProblems,
  isCategoryEditable,
  isRosterOpen,
  isRosterStructureEditable,
  mainRungs,
  moveItem,
  shuffled,
  sparesByRung,
} from '../comp-category-rules';
import { FINISHED_COMPS_SHOWN, orderGymComps } from '../comp-summaries';
import { STORY_COMP_CATEGORY } from '../../../dev/fixtures/comps';

function summary(uuid: string, status: CompSummary['status'], startsAt: string | null): CompSummary {
  return {
    uuid,
    boardUuid: 'board-1',
    boardName: 'Main wall',
    name: uuid,
    startsAt,
    status,
    categoryCount: 1,
    viewerRole: null,
  };
}

describe('orderGymComps', () => {
  it('puts live first, then upcoming soonest first, drafts, then recent finished', () => {
    const ordered = orderGymComps([
      summary('finished-old', 'finished', '2026-01-01T18:00:00Z'),
      summary('draft', 'draft', null),
      summary('later', 'scheduled', '2027-03-01T18:00:00Z'),
      summary('cancelled', 'cancelled', '2027-01-01T18:00:00Z'),
      summary('live', 'live', '2026-12-20T18:00:00Z'),
      summary('sooner', 'scheduled', '2027-01-01T18:00:00Z'),
      summary('no-date', 'scheduled', null),
      summary('finished-new', 'finished', '2026-11-01T18:00:00Z'),
    ]);
    expect(ordered.map((comp) => comp.uuid)).toEqual([
      'live',
      'sooner',
      'later',
      'no-date',
      'draft',
      'finished-new',
      'finished-old',
    ]);
  });

  it(`keeps only the ${FINISHED_COMPS_SHOWN} newest finished comps`, () => {
    const finished = Array.from({ length: 5 }, (_, index) =>
      summary(`finished-${index}`, 'finished', `2026-0${index + 1}-01T18:00:00Z`),
    );
    expect(orderGymComps(finished).map((comp) => comp.uuid)).toEqual(['finished-4', 'finished-3', 'finished-2']);
  });
});

describe('ladder', () => {
  it('lists main climbs by position and spares under their climb', () => {
    expect(mainRungs(STORY_COMP_CATEGORY).map((rung) => rung.uuid)).toEqual([
      'story-rung-1',
      'story-rung-2',
      'story-rung-3',
      'story-rung-4',
    ]);
    expect(
      sparesByRung(STORY_COMP_CATEGORY)
        .get('story-rung-2')
        ?.map((rung) => rung.uuid),
    ).toEqual(['story-rung-2-spare']);
  });
});

describe('categoryReadinessProblems', () => {
  it('is empty for a category the server would accept', () => {
    expect(categoryReadinessProblems(STORY_COMP_CATEGORY)).toEqual([]);
  });

  it('names an empty ladder and no divisions', () => {
    expect(categoryReadinessProblems({ rungs: [], divisions: [] })).toEqual([
      { kind: 'no_climbs' },
      { kind: 'no_divisions' },
    ]);
  });

  it('names a division that starts past the last climb, ignoring spares', () => {
    const divisions = [{ uuid: 'division-a', name: 'Youth', startRungPosition: 5, position: 1 }];
    expect(categoryReadinessProblems({ rungs: STORY_COMP_CATEGORY.rungs, divisions })).toEqual([
      { kind: 'division_start_beyond_ladder', divisionName: 'Youth', startPosition: 5, ladderLength: 4 },
    ]);
  });
});

describe('moveItem and shuffled', () => {
  it.each([
    [0, 2, ['b', 'c', 'a', 'd']],
    [3, 0, ['d', 'a', 'b', 'c']],
    [1, 99, ['a', 'c', 'd', 'b']],
    [2, -4, ['c', 'a', 'b', 'd']],
    [7, 0, ['a', 'b', 'c', 'd']],
  ])('moves %d to %d', (from, to, expected) => {
    expect(moveItem(['a', 'b', 'c', 'd'], from, to)).toEqual(expected);
  });

  it('shuffles a copy and keeps every item', () => {
    const items = ['a', 'b', 'c', 'd'];
    const result = shuffled(items, () => 0);
    expect(result).toEqual(['b', 'c', 'd', 'a']);
    expect(items).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('what each category status allows', () => {
  it.each([
    ['draft', true, true, true],
    ['ready', false, true, true],
    ['live', false, true, false],
    ['paused', false, true, false],
    ['finished', false, false, false],
    ['published', false, false, false],
  ] as const)('%s', (status, editable, rosterOpen, structure) => {
    expect(isCategoryEditable({ status })).toBe(editable);
    expect(isRosterOpen({ status })).toBe(rosterOpen);
    expect(isRosterStructureEditable({ status })).toBe(structure);
  });
});

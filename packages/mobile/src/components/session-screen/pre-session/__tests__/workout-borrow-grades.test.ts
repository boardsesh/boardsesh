// A warm-up or cool-down row whose grade ran short borrows only from easier
// grades: a harder warm-up is no warm-up. Main-set rows borrow both ways
// (workout-preview-pool-borrow.test.ts).
import { describe, expect, it, vi } from 'vitest';
import type { Climb, UserBoard } from '@boardsesh/shared-schema';
import type { GeneratorGradeScale } from '@boardsesh/playlist-generator';

vi.mock('expo-crypto', () => {
  let counter = 0;
  return { randomUUID: () => `qi-${counter++}` };
});

import { DEFAULT_WORKOUT_FILTERS } from '../workout-blocks';
import { borrowSlotAt } from '../workout-borrow-grades';
import {
  buildPreview,
  refreshSlotInState,
  NO_TOP_UPS,
  type FetchGradePool,
  type PreviewFetchContext,
  type PreviewItem,
  type PreviewSlot,
} from '../workout-preview-pool';

const ctx: PreviewFetchContext = {
  board: { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 } as UserBoard,
  isAuthenticated: true,
};

/** A dense scale, 14..22. */
const GRADES: GeneratorGradeScale = Array.from({ length: 9 }, (_, index) => ({ difficulty_id: index + 14 }));

const slot = (grade: number, index: number, section: PreviewSlot['section'] = 'warmUp'): PreviewSlot => ({
  grade,
  section,
  index,
  stageId: `stage-${section}`,
  filters: DEFAULT_WORKOUT_FILTERS,
});

/** A fetcher where each grade has the climbs `countByGrade` names, every one searched out. */
const catalogue = (countByGrade: Record<number, number>) =>
  vi.fn<FetchGradePool>(async (grade) => ({
    climbs: Array.from({ length: countByGrade[grade] ?? 0 }, (_, index) => ({ uuid: `g${grade}-${index}` }) as Climb),
    topUpTiers: NO_TOP_UPS,
    exhausted: true,
  }));

const gradeOfClimb = (preview: PreviewItem) => Number(preview.item.climb.uuid.split('-')[0].slice(1));

describe('borrowSlotAt', () => {
  it('moves a main-set slot either way and a warm-up or cool-down slot only easier', () => {
    expect(borrowSlotAt(slot(18, 0, 'main'), GRADES, 1)?.grade).toBe(19);
    expect(borrowSlotAt(slot(18, 0, 'warmUp'), GRADES, 1)).toBeNull();
    expect(borrowSlotAt(slot(18, 0, 'coolDown'), GRADES, 2)).toBeNull();
    expect(borrowSlotAt(slot(18, 0, 'warmUp'), GRADES, -2)?.grade).toBe(16);
  });
});

describe('a short warm-up row', () => {
  it('takes two grades easier over one grade harder', async () => {
    const preview = await buildPreview([slot(18, 0)], ctx, catalogue({ 19: 5, 16: 1 }), GRADES);

    expect(preview.items.map(gradeOfClimb)).toEqual([16]);
    expect(preview.items[0].borrowedFrom).toEqual({ plannedGrade: 18 });
  });

  it('stays empty, and searches no harder grade, rather than take a harder climb', async () => {
    const fetchPool = catalogue({ 19: 5, 20: 5 });

    const preview = await buildPreview([slot(18, 0, 'coolDown')], ctx, fetchPool, GRADES);

    expect(preview.items).toEqual([]);
    expect(fetchPool.mock.calls.map(([grade]) => grade).toSorted((left, right) => left - right)).toEqual([16, 17, 18]);
  });

  it('stays below the ladder that kept the thin grades through an edit', async () => {
    // One climb at each ladder grade, all held by the ladder's kept rows.
    const fetchPool = catalogue({ 16: 5, 17: 5, 18: 1, 19: 1, 20: 1 });
    const ladder = [slot(18, 3, 'increasing'), slot(19, 4, 'increasing'), slot(20, 5, 'peak')];
    const first = await buildPreview(ladder, ctx, fetchPool, GRADES);
    const warmUp = [slot(18, 0), slot(19, 1), slot(20, 2)];
    const kept = [undefined, undefined, undefined, ...first.items.map((row) => row.item)];

    const second = await buildPreview([...warmUp, ...ladder], ctx, fetchPool, GRADES, {
      cache: first,
      keptItems: kept,
    });

    // 18 and 19 borrow from 17 or 16. 20 reaches only 19 and 18, both on the
    // ladder, so it shows as missing instead of taking a 21.
    const warmUpRows = second.items.filter((row) => row.slot.section === 'warmUp');
    expect(warmUpRows.map((row) => row.borrowedFrom?.plannedGrade)).toEqual([18, 19]);
    expect(warmUpRows.every((row) => gradeOfClimb(row) <= 17)).toBe(true);
  });

  it('refreshes from easier grades only', async () => {
    const fetchPool = catalogue({ 17: 1, 19: 5 });
    const state = await buildPreview([slot(18, 0)], ctx, fetchPool, GRADES);
    expect(gradeOfClimb(state.items[0])).toBe(17);

    const { changed } = await refreshSlotInState(state, state.items[0].item.uuid, ctx, fetchPool, undefined, GRADES);

    expect(changed).toBe(false);
  });
});

// @vitest-environment jsdom
// A Set angle block in the live preview: the blocks after it fetch their climbs
// at its angle, the ones before it at the board's, and Start hands over a run
// whose stages say which angle each one was picked at.
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Climb, UserBoard } from '@boardsesh/shared-schema';
import { DEFAULT_LADDER_OPTIONS, type GeneratorGradeScale } from '@boardsesh/playlist-generator';
import { type GeneratorSelection, type WorkoutBlock } from '../workout-blocks';
import type { FetchGradePool } from '../workout-preview-pool';

vi.mock('expo-crypto', () => {
  let counter = 0;
  return { randomUUID: () => `uuid-${counter++}` };
});
vi.mock('../select-climbs-for-plan', () => ({ fetchGradePool: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

import { useWorkoutPreview } from '../use-workout-preview';

// The MoonBoard case from the request: warm up at 25°, then the session at 40°.
const board = { boardType: 'moonboard', layoutId: 1, sizeId: 1, setIds: '1', angle: 25 } as UserBoard;
const grades: GeneratorGradeScale = Array.from({ length: 20 }, (_, index) => ({ difficulty_id: index + 10 }));
const ANY_FILTERS = {
  minAscents: 0,
  minRating: 0,
  onlyTallClimbs: false,
  onlyWideClimbs: false,
  climbBias: 'any',
} as const;

const selection: GeneratorSelection = {
  blocks: [
    { id: 'warm', kind: 'warmUp', warmUpType: 'standard', filters: ANY_FILTERS },
    { id: 'angle', kind: 'setAngle', angle: 40, filters: ANY_FILTERS },
    {
      id: 'ladder',
      kind: 'workout',
      options: { ...DEFAULT_LADDER_OPTIONS, targetGrade: 20, numberOfSteps: 3, climbsPerStep: 1 },
      filters: ANY_FILTERS,
    },
  ] satisfies WorkoutBlock[],
};

// Every climb's uuid names the angle and grade it was fetched at.
const fetchPool = vi.fn<FetchGradePool>(async (grade, ctx) => ({
  climbs: Array.from({ length: 10 }, (_, index) => ({ uuid: `a${ctx.board.angle}-g${grade}-${index}` }) as Climb),
  topUpTiers: new Map(),
}));

describe('useWorkoutPreview with a Set angle block', () => {
  it('fetches the blocks after it at its angle, and the run carries that angle', async () => {
    const { result } = renderHook(() =>
      useWorkoutPreview(selection, board, { isAuthenticated: false }, { fetchPool, grades }),
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));

    const fetchedAt = (section: string) =>
      result.current.items
        .filter((preview) => preview.slot.section === section)
        .map((preview) => preview.item.climb.uuid.split('-')[0]);
    expect(fetchedAt('warmUp')).toEqual(['a25', 'a25', 'a25', 'a25']);
    expect(new Set([...fetchedAt('increasing'), ...fetchedAt('peak')])).toEqual(new Set(['a40']));

    // The Set angle block made no stage: two stages, the ladder's at 40°.
    const { run } = result.current.toStagedQueueItems();
    expect(run?.stages.map((stage) => [stage.kind, stage.angle])).toEqual([
      ['warmUp', undefined],
      ['ladder', 40],
    ]);
  });
});

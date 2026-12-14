// The grades a warm-up stage plans: a ramp up to where the next workout stage
// starts, or a cool-down from where the one before it ends.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GRADE_FOCUS_OPTIONS,
  DEFAULT_LADDER_OPTIONS,
  DEFAULT_PYRAMID_OPTIONS,
  DEFAULT_VOLUME_OPTIONS,
  type GeneratorGradeScale,
  type WorkoutPlan,
  type WorkoutStage,
  generateStagedPlan,
  planFromBlocks,
} from '../index';

const DENSE_GRADES: GeneratorGradeScale = Array.from({ length: 33 }, (_, i) => ({ difficulty_id: i + 1 }));
const MOONBOARD_GRADES: GeneratorGradeScale = Array.from({ length: 16 }, (_, i) => ({ difficulty_id: i + 13 }));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('generateStagedPlan warm-up ramps', () => {
  it('keeps a warm-up below where an ascending ladder starts', () => {
    const plan: WorkoutPlan = {
      stages: [
        { id: 'warm', kind: 'warmUp', warmUpType: 'standard' },
        {
          id: 'ladder',
          kind: 'ladder',
          options: { ...DEFAULT_LADDER_OPTIONS, warmUp: 'none', targetGrade: 20, numberOfSteps: 5, climbsPerStep: 2 },
        },
        { id: 'cool', kind: 'warmUp', warmUpType: 'standard' },
      ],
    };
    const staged = generateStagedPlan(plan, DENSE_GRADES);
    const gradesOf = (stageId: string) => staged.filter((slot) => slot.stageId === stageId).map((slot) => slot.grade);

    expect(gradesOf('ladder')).toEqual([16, 16, 17, 17, 18, 18, 19, 19, 20, 20]);
    expect(gradesOf('warm')).toEqual([12, 13, 14, 15]);
    // The cool-down after it still eases off from where the ladder ends.
    expect(gradesOf('cool')).toEqual([19, 18, 17, 16]);
  });

  it('keeps a warm-up below the base of a pyramid', () => {
    const plan: WorkoutPlan = {
      stages: [
        { id: 'warm', kind: 'warmUp', warmUpType: 'standard' },
        {
          id: 'pyramid',
          kind: 'pyramid',
          options: { ...DEFAULT_PYRAMID_OPTIONS, warmUp: 'none', targetGrade: 20, numberOfSteps: 5, climbsPerStep: 1 },
        },
      ],
    };
    const staged = generateStagedPlan(plan, DENSE_GRADES);

    expect(staged.map((slot) => slot.grade)).toEqual([14, 15, 16, 17, 18, 19, 20, 19, 18]);
    expect(staged.map((slot) => slot.index)).toEqual(staged.map((_, position) => position));
  });
});

describe('a warm-up block with a picked grade', () => {
  const ladder = {
    kind: 'workout' as const,
    options: { ...DEFAULT_LADDER_OPTIONS, warmUp: 'none' as const, targetGrade: 20 },
  };
  const warmUpGrades = (blocks: Parameters<typeof planFromBlocks>[0]) =>
    generateStagedPlan(
      planFromBlocks(blocks, (position) => `stage-${position}`),
      DENSE_GRADES,
    )
      .filter((slot) => slot.stageId === 'stage-0')
      .map((slot) => slot.grade);

  it('ramps up to the picked grade instead of where the next block starts', () => {
    expect(warmUpGrades([{ kind: 'warmUp', warmUpType: 'standard' }, ladder])).toEqual([12, 13, 14, 15]);
    expect(warmUpGrades([{ kind: 'warmUp', warmUpType: 'standard', targetGrade: 14 }, ladder])).toEqual([
      10, 11, 12, 13,
    ]);
  });

  it('ignores the picked grade once no workout block follows, and eases off instead', () => {
    const plan = planFromBlocks(
      [ladder, { kind: 'warmUp', warmUpType: 'standard', targetGrade: 14 }],
      (position) => `stage-${position}`,
    );

    expect(plan.stages[1]).not.toHaveProperty('targetGrade');
    expect(
      generateStagedPlan(plan, DENSE_GRADES)
        .filter((slot) => slot.stageId === 'stage-1')
        .map((slot) => slot.grade),
    ).toEqual([19, 18, 17, 16]);
  });
});

describe('generateStagedPlan cool-downs', () => {
  const volumeStage = (id: string, targetGrade: number, mainSetClimbs: number): WorkoutStage => ({
    id,
    kind: 'volume',
    options: { ...DEFAULT_VOLUME_OPTIONS, warmUp: 'none', targetGrade, mainSetClimbs },
  });

  it('steps a warm-up after a V5 volume block back down from V4 to V1', () => {
    const plan: WorkoutPlan = {
      stages: [volumeStage('main', 5, 3), { id: 'cool', kind: 'warmUp', warmUpType: 'standard' }],
    };

    expect(generateStagedPlan(plan, DENSE_GRADES)).toEqual([
      { grade: 5, section: 'main', index: 0, stageId: 'main' },
      { grade: 5, section: 'main', index: 1, stageId: 'main' },
      { grade: 5, section: 'main', index: 2, stageId: 'main' },
      { grade: 4, section: 'coolDown', index: 3, stageId: 'cool' },
      { grade: 3, section: 'coolDown', index: 4, stageId: 'cool' },
      { grade: 2, section: 'coolDown', index: 5, stageId: 'cool' },
      { grade: 1, section: 'coolDown', index: 6, stageId: 'cool' },
    ]);
  });

  const coolDownGradesAfter = (stages: WorkoutStage[]) =>
    generateStagedPlan({ stages: [...stages, { id: 'cool', kind: 'warmUp', warmUpType: 'standard' }] }, DENSE_GRADES)
      .filter((slot) => slot.stageId === 'cool')
      .map((slot) => slot.grade);

  it('carries on down from where a pyramid ends, never climbing back up to its peak', () => {
    const pyramid: WorkoutStage = {
      id: 'main',
      kind: 'pyramid',
      options: { ...DEFAULT_PYRAMID_OPTIONS, warmUp: 'none', targetGrade: 15 },
    };
    const plan: WorkoutPlan = { stages: [pyramid, { id: 'cool', kind: 'warmUp', warmUpType: 'standard' }] };

    expect(generateStagedPlan(plan, DENSE_GRADES).map((slot) => `${slot.section}:${slot.grade}`)).toEqual([
      'increasing:13',
      'increasing:14',
      'peak:15',
      'decreasing:14',
      'decreasing:13',
      'coolDown:12',
      'coolDown:11',
      'coolDown:10',
      'coolDown:9',
    ]);
  });

  it('eases off from the top of a ladder, which ends on its target grade', () => {
    const ladder: WorkoutStage = {
      id: 'main',
      kind: 'ladder',
      options: { ...DEFAULT_LADDER_OPTIONS, warmUp: 'none', targetGrade: 15 },
    };

    expect(coolDownGradesAfter([ladder])).toEqual([14, 13, 12, 11]);
  });

  it('starts below the last climb of a volume block whose spread ended low', () => {
    // Every draw is the bottom of the spread: the block's climbs all land on V8.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const spread: WorkoutStage = {
      id: 'main',
      kind: 'volume',
      options: { ...DEFAULT_VOLUME_OPTIONS, warmUp: 'none', targetGrade: 10, mainSetClimbs: 2, mainSetVariability: 2 },
    };

    expect(coolDownGradesAfter([spread])).toEqual([7, 6, 5, 4]);
  });

  it("never starts above the block's grade when a volume spread ended high", () => {
    // Every draw is the top of the spread: the block's climbs all land on V12.
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const spread: WorkoutStage = {
      id: 'main',
      kind: 'volume',
      options: { ...DEFAULT_VOLUME_OPTIONS, warmUp: 'none', targetGrade: 10, mainSetClimbs: 2, mainSetVariability: 2 },
    };

    expect(coolDownGradesAfter([spread])).toEqual([9, 8, 7, 6]);
  });

  it('eases off from the target grade of a block that planned no climbs', () => {
    expect(coolDownGradesAfter([volumeStage('main', 10, 0)])).toEqual([9, 8, 7, 6]);
  });

  it('leaves a warm-up between two blocks ramping up to the block after it', () => {
    const plan: WorkoutPlan = {
      stages: [
        volumeStage('first', 5, 1),
        { id: 'warm', kind: 'warmUp', warmUpType: 'standard' },
        volumeStage('second', 10, 1),
      ],
    };

    expect(generateStagedPlan(plan, DENSE_GRADES).map((slot) => [slot.stageId, slot.section, slot.grade])).toEqual([
      ['first', 'main', 5],
      ['warm', 'warmUp', 6],
      ['warm', 'warmUp', 7],
      ['warm', 'warmUp', 8],
      ['warm', 'warmUp', 9],
      ['second', 'main', 10],
    ]);
  });

  it('plans nothing for a warm-up with no workout on either side', () => {
    const plan: WorkoutPlan = {
      stages: [
        { id: 'first', kind: 'warmUp', warmUpType: 'standard' },
        { id: 'second', kind: 'warmUp', warmUpType: 'extended' },
      ],
    };

    expect(generateStagedPlan(plan, DENSE_GRADES)).toEqual([]);
  });

  it('eases two trailing warm-ups off from the last workout block, skipping the warm-up between', () => {
    const plan: WorkoutPlan = {
      stages: [
        volumeStage('first', 20, 1),
        volumeStage('last', 8, 1),
        { id: 'cool-1', kind: 'warmUp', warmUpType: 'standard' },
        { id: 'cool-2', kind: 'warmUp', warmUpType: 'standard' },
      ],
    };
    const coolDownGrades = (stageId: string) =>
      generateStagedPlan(plan, DENSE_GRADES)
        .filter((slot) => slot.stageId === stageId)
        .map((slot) => slot.grade);

    expect(coolDownGrades('cool-1')).toEqual([7, 6, 5, 4]);
    expect(coolDownGrades('cool-2')).toEqual([7, 6, 5, 4]);
  });

  it('eases off from the nearest workout stage it can run, past one whose kind drifted', () => {
    const driftedStage = {
      id: 'drifted',
      kind: 'ladder',
      options: { ...DEFAULT_GRADE_FOCUS_OPTIONS, warmUp: 'none', targetGrade: 20, numberOfClimbs: 3 },
    } as unknown as WorkoutStage;
    const plan: WorkoutPlan = {
      stages: [volumeStage('main', 10, 1), driftedStage, { id: 'cool', kind: 'warmUp', warmUpType: 'standard' }],
    };

    expect(generateStagedPlan(plan, DENSE_GRADES).map((slot) => [slot.stageId, slot.grade])).toEqual([
      ['main', 10],
      ['cool', 9],
      ['cool', 8],
      ['cool', 7],
      ['cool', 6],
    ]);
  });

  // Partner warm-ups set their own range (docs/integrations/partner-api.md, "Blocks").
  it('keeps a trailing warm-up with its own target ramping up to it', () => {
    const plan: WorkoutPlan = {
      stages: [volumeStage('main', 10, 1), { id: 'warm', kind: 'warmUp', warmUpType: 'standard', targetGrade: 5 }],
    };

    expect(
      generateStagedPlan(plan, DENSE_GRADES)
        .filter((slot) => slot.stageId === 'warm')
        .map((slot) => [slot.section, slot.grade]),
    ).toEqual([
      ['warmUp', 1],
      ['warmUp', 2],
      ['warmUp', 3],
      ['warmUp', 4],
    ]);
  });

  it('eases off at the lowest grade with every climb at that grade, as a warm-up there would', () => {
    const plan: WorkoutPlan = {
      stages: [volumeStage('main', 13, 1), { id: 'cool', kind: 'warmUp', warmUpType: 'standard' }],
    };

    expect(
      generateStagedPlan(plan, MOONBOARD_GRADES)
        .filter((slot) => slot.stageId === 'cool')
        .map((slot) => slot.grade),
    ).toEqual([13, 13, 13, 13]);
  });
});

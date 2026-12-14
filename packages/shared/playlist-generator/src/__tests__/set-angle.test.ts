// A Set angle block: it plans no climbs and makes no stage, and every stage
// after it carries its angle into the plan, the run and the run's position.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRADE_FOCUS_OPTIONS,
  DEFAULT_LADDER_OPTIONS,
  appendStageToRun,
  buildWorkoutRun,
  generateStagedPlan,
  locateInRun,
  planFromBlocks,
  type GeneratorGradeScale,
  type WorkoutBlockSpec,
} from '../index';

const DENSE_GRADES: GeneratorGradeScale = Array.from({ length: 33 }, (_, i) => ({ difficulty_id: i + 1 }));
const stageIds = (position: number) => `stage-${position}`;
const warmUp: WorkoutBlockSpec = { kind: 'warmUp', warmUpType: 'standard' };
const ladder: WorkoutBlockSpec = {
  kind: 'workout',
  options: { ...DEFAULT_LADDER_OPTIONS, warmUp: 'none', targetGrade: 20, numberOfSteps: 2, climbsPerStep: 1 },
};
const focus: WorkoutBlockSpec = {
  kind: 'workout',
  options: { ...DEFAULT_GRADE_FOCUS_OPTIONS, warmUp: 'none', targetGrade: 18, numberOfClimbs: 1 },
};

describe('planFromBlocks with Set angle blocks', () => {
  it('makes no stage for one, and gives every stage after it its angle until the next', () => {
    const plan = planFromBlocks(
      [warmUp, { kind: 'setAngle', angle: 40 }, ladder, { kind: 'setAngle', angle: 50 }, focus],
      stageIds,
    );

    expect(plan.stages.map((stage) => [stage.id, stage.kind, stage.angle])).toEqual([
      ['stage-0', 'warmUp', undefined],
      ['stage-1', 'ladder', 40],
      ['stage-2', 'gradeFocus', 50],
    ]);
    expect(plan.stages[0]).not.toHaveProperty('angle');
  });

  it('plans the same grades as without it', () => {
    const withAngle = generateStagedPlan(
      planFromBlocks([warmUp, { kind: 'setAngle', angle: 40 }, ladder], stageIds),
      DENSE_GRADES,
    );
    const without = generateStagedPlan(planFromBlocks([warmUp, ladder], stageIds), DENSE_GRADES);

    expect(withAngle.map((slot) => slot.grade)).toEqual(without.map((slot) => slot.grade));
  });

  it('keeps a picked warm-up grade when a Set angle block sits between it and the workout', () => {
    const plan = planFromBlocks(
      [{ kind: 'warmUp', warmUpType: 'standard', targetGrade: 14 }, { kind: 'setAngle', angle: 40 }, ladder],
      stageIds,
    );

    expect(plan.stages[0]).toMatchObject({ kind: 'warmUp', targetGrade: 14 });
  });
});

describe('the run with Set angle stages', () => {
  const plan = planFromBlocks([warmUp, { kind: 'setAngle', angle: 40 }, ladder], stageIds);
  const run = buildWorkoutRun(
    [
      { uuid: 'w1', stageId: 'stage-0' },
      { uuid: 'l1', stageId: 'stage-1' },
    ],
    plan,
  );

  it('carries each stage angle into the run and the climb position', () => {
    expect(run.stages.map((stage) => stage.angle)).toEqual([undefined, 40]);
    expect(locateInRun(run, 'w1', ['w1', 'l1'])).not.toHaveProperty('angle');
    expect(locateInRun(run, 'l1', ['w1', 'l1'])?.angle).toBe(40);
  });

  it('keeps the angle of a stage appended mid-session', () => {
    const appended = appendStageToRun(run, { id: 'added', kind: 'volume', angle: 50 }, ['v1']);

    expect(appended.stages.at(-1)).toMatchObject({ id: 'added', angle: 50 });
  });
});

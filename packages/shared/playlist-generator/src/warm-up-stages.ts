// What a warm-up stage plans, read off the workout stages around it: a ramp up
// to where the next one starts, or a cool-down from where the one before ends.
import { generateWarmUp, openingGrade } from './generate';
import type { WarmUpStage, WorkoutMainStage, WorkoutStage } from './stages';
import type { GeneratorGradeScale, PlannedClimbSlot } from './types';

// Persisted data can drift from the types; a workout stage only counts when its
// kind still names the generator its options are for.
export const isRunnableMainStage = (stage: WorkoutStage | undefined): stage is WorkoutMainStage =>
  stage !== undefined && stage.kind !== 'warmUp' && stage.kind === stage.options.type;

/** The position of the first runnable workout stage after `stagePosition`, skipping warm-ups, or -1. */
const nextMainStagePosition = (stages: readonly WorkoutStage[], stagePosition: number): number => {
  for (let after = stagePosition + 1; after < stages.length; after++) {
    if (isRunnableMainStage(stages[after])) {
      return after;
    }
  }
  return -1;
};

/**
 * The grade a warm-up ramps up to: its own `targetGrade`, else the grade the
 * first runnable workout stage after it opens on (`openingGrade`), read from
 * what that stage planned. So a warm-up before a V4+ to V7 ladder tops out
 * below V4+, never inside the ladder.
 */
const warmUpRampTarget = (
  stages: readonly WorkoutStage[],
  stage: WarmUpStage,
  stagePosition: number,
  slotsByStagePosition: readonly (readonly PlannedClimbSlot[])[],
): number | undefined => {
  if (stage.targetGrade !== undefined) {
    return stage.targetGrade;
  }
  const nextPosition = nextMainStagePosition(stages, stagePosition);
  const next = stages[nextPosition];
  if (!isRunnableMainStage(next)) {
    return undefined;
  }
  return openingGrade(next.options, slotsByStagePosition[nextPosition] ?? []);
};

/**
 * Where the warm-up at `stagePosition` takes a cool-down from: the position of
 * the nearest runnable workout stage before it, skipping warm-ups. -1 when it
 * ramps up instead (`warmUpRampTarget`) or no runnable workout stage comes
 * before it.
 */
export const coolDownSourcePosition = (
  stages: readonly WorkoutStage[],
  stage: WarmUpStage,
  stagePosition: number,
): number => {
  if (stage.targetGrade !== undefined || nextMainStagePosition(stages, stagePosition) !== -1) {
    return -1;
  }
  for (let before = stagePosition - 1; before >= 0; before--) {
    if (isRunnableMainStage(stages[before])) {
      return before;
    }
  }
  return -1;
};

/**
 * A warm-up stage's slots. It ramps up to `warmUpRampTarget`. With nothing to
 * ramp to, it is a cool-down after the nearest workout stage before it: the
 * climbs the same warm-up would plan for the grade that stage ends on, hardest
 * first, in the `coolDown` section. That stage ends on its last planned climb,
 * capped at its target grade (a volume block's spread can end above it), so the
 * cool-down always starts below the climb before it: after a pyramid it carries
 * on down from the last step. A warm-up with no workout on either side plans
 * nothing. `slotsByStagePosition` holds what every workout stage planned.
 */
export const warmUpStageSlots = (
  stages: readonly WorkoutStage[],
  stagePosition: number,
  stage: WarmUpStage,
  slotsByStagePosition: readonly (readonly PlannedClimbSlot[])[],
  grades: GeneratorGradeScale,
): PlannedClimbSlot[] => {
  const rampTarget = warmUpRampTarget(stages, stage, stagePosition, slotsByStagePosition);
  if (rampTarget !== undefined) {
    return generateWarmUp(rampTarget, stage.warmUpType, grades);
  }

  const sourcePosition = coolDownSourcePosition(stages, stage, stagePosition);
  const source = stages[sourcePosition];
  if (!isRunnableMainStage(source)) {
    return [];
  }
  const sourceSlots = slotsByStagePosition[sourcePosition] ?? [];
  const lastSourceSlot = sourceSlots[sourceSlots.length - 1];
  const easeOffFrom = lastSourceSlot
    ? Math.min(source.options.targetGrade, lastSourceSlot.grade)
    : source.options.targetGrade;
  return generateWarmUp(easeOffFrom, stage.warmUpType, grades)
    .reverse()
    .map((slot, index): PlannedClimbSlot => ({ ...slot, section: 'coolDown', index }));
};

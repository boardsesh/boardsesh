import {
  type FourByFourOptions,
  type GeneratorGradeScale,
  type GeneratorOptions,
  type GradeFocusOptions,
  type LadderOptions,
  type LimitBoulderingOptions,
  type OnTheMinuteOptions,
  type PlannedClimbSlot,
  type PyramidOptions,
  type VolumeOptions,
  type WarmUpType,
  WARM_UP_CONFIG,
} from './types';

const clampGrade = (grade: number, grades: GeneratorGradeScale): number => {
  const minGrade = grades[0]?.difficulty_id ?? grade;
  const maxGrade = grades[grades.length - 1]?.difficulty_id ?? grade;
  return Math.max(minGrade, Math.min(maxGrade, grade));
};

const getTargetGradeIndex = (targetGrade: number, grades: GeneratorGradeScale): number => {
  if (grades.length === 0) {
    return -1;
  }
  const targetIndex = grades.findIndex((grade) => grade.difficulty_id >= targetGrade);
  return targetIndex >= 0 ? targetIndex : grades.length - 1;
};

const getPyramidGrade = (targetGrade: number, distanceFromPeak: number, grades: GeneratorGradeScale): number => {
  if (distanceFromPeak === 0) {
    return targetGrade;
  }
  if (grades.length === 0) {
    return targetGrade - distanceFromPeak;
  }
  const targetIndex = getTargetGradeIndex(targetGrade, grades);
  const gradeIndex = Math.max(0, targetIndex - distanceFromPeak);
  return grades[gradeIndex].difficulty_id;
};

export const generateWarmUp = (
  targetGrade: number,
  warmUpType: WarmUpType,
  grades: GeneratorGradeScale,
): PlannedClimbSlot[] => {
  if (warmUpType === 'none' || grades.length === 0) {
    return [];
  }

  const config = WARM_UP_CONFIG[warmUpType];
  const slots: PlannedClimbSlot[] = [];

  // Iterate over the grades array by index — difficulty_id values aren't
  // guaranteed to be dense contiguous integers (MoonBoard starts at 13;
  // future boards may skip values entirely). Walking the array keeps the
  // warm-up grounded in the real grade table.
  const targetIndex = grades.findIndex((grade) => grade.difficulty_id >= targetGrade);
  if (targetIndex < 0) {
    return [];
  }

  const startIndex = Math.max(0, targetIndex - config.grades);
  const warmUpGrades = targetIndex === 0 ? [{ difficulty_id: targetGrade }] : grades.slice(startIndex, targetIndex);
  const totalClimbs = config.grades * config.climbsPerGrade;
  const climbsPerGrade = Math.floor(totalClimbs / warmUpGrades.length);
  const remainder = totalClimbs % warmUpGrades.length;
  let slotIndex = 0;

  for (let i = 0; i < warmUpGrades.length; i++) {
    // Assign remainder climbs to easier grades first, preserving ascending order.
    const climbCount = climbsPerGrade + (i < remainder ? 1 : 0);
    for (let copy = 0; copy < climbCount; copy++) {
      slots.push({
        grade: warmUpGrades[i].difficulty_id,
        section: 'warmUp',
        index: slotIndex++,
      });
    }
  }

  return slots;
};

/**
 * The grade a workout opens on, the one its warm-up ramps up to: its first
 * climb, so the warm-up stays below where the workout starts (a ladder's first
 * step, a pyramid's base, a descending ladder's top). Volume's spread comes in
 * random order, so it opens on its target grade.
 */
export const openingGrade = (options: GeneratorOptions, mainSlots: readonly PlannedClimbSlot[]): number =>
  options.type === 'volume' ? options.targetGrade : (mainSlots[0]?.grade ?? options.targetGrade);

/** `openingGrade` for a workout's options alone, for a label that has no plan at hand. */
export const planOpeningGrade = (options: GeneratorOptions, grades: GeneratorGradeScale): number =>
  options.type === 'volume'
    ? options.targetGrade
    : openingGrade(options, generateWorkoutPlan({ ...options, warmUp: 'none' }, grades));

/** `mainSlots` behind the warm-up `options.warmUp` asks for, every index (and repeat twin) shifted past it. */
const withWarmUp = (
  options: GeneratorOptions,
  mainSlots: readonly PlannedClimbSlot[],
  grades: GeneratorGradeScale,
): PlannedClimbSlot[] => {
  const warmUp = generateWarmUp(openingGrade(options, mainSlots), options.warmUp, grades);
  const offset = warmUp.length;
  const shifted = mainSlots.map((slot) => {
    const moved: PlannedClimbSlot = { ...slot, index: slot.index + offset };
    if (slot.repeatOfIndex !== undefined) {
      moved.repeatOfIndex = slot.repeatOfIndex + offset;
    }
    return moved;
  });
  return [...warmUp, ...shifted];
};

export const generateVolumePlan = (options: VolumeOptions, grades: GeneratorGradeScale): PlannedClimbSlot[] => {
  const slots: PlannedClimbSlot[] = [];

  for (let i = 0; i < options.mainSetClimbs; i++) {
    let grade: number;
    if (options.mainSetVariability === 0) {
      grade = options.targetGrade;
    } else {
      const offset = Math.round((Math.random() * 2 - 1) * options.mainSetVariability);
      grade = clampGrade(options.targetGrade + offset, grades);
    }

    slots.push({
      grade,
      section: 'main',
      index: i,
    });
  }

  return withWarmUp(options, slots, grades);
};

export const generatePyramidPlan = (options: PyramidOptions, grades: GeneratorGradeScale): PlannedClimbSlot[] => {
  const slots: PlannedClimbSlot[] = [];
  const stepCount = Math.max(0, options.numberOfSteps);
  const climbsPerStep = Math.max(0, options.climbsPerStep);
  const center = (stepCount - 1) / 2;
  const repeatOnWayDown = options.repeatOnWayDown === true;
  const firstIndexOfStep: number[] = [];
  let currentIndex = slots.length;

  for (let step = 0; step < stepCount; step++) {
    const distanceFromPeak = Math.floor(Math.abs(step - center));
    const grade = getPyramidGrade(options.targetGrade, distanceFromPeak, grades);
    const resolveSection = () => {
      if (distanceFromPeak === 0) {
        return 'peak' as const;
      }
      if (step < center) {
        return 'increasing' as const;
      }
      return 'decreasing' as const;
    };
    const section = resolveSection();
    firstIndexOfStep.push(currentIndex);

    for (let climb = 0; climb < climbsPerStep; climb++) {
      const slot: PlannedClimbSlot = { grade, section, index: currentIndex++ };
      // The way down retraces the way up in exact reverse: step `stepCount - 1 -
      // step` is its twin at the same grade, and within the step the last climb
      // up is the first one down (B2 B1 A2 A1). Only `decreasing` steps repeat:
      // an even step count plans two peak steps, and mirroring them would put one
      // climb on two pages in a row.
      if (repeatOnWayDown && section === 'decreasing') {
        slot.repeatOfIndex = firstIndexOfStep[stepCount - 1 - step] + (climbsPerStep - 1 - climb);
      }
      slots.push(slot);
    }
  }

  return withWarmUp(options, slots, grades);
};

export const generateLadderPlan = (options: LadderOptions, grades: GeneratorGradeScale): PlannedClimbSlot[] => {
  const slots: PlannedClimbSlot[] = [];
  const stepCount = Math.max(0, options.numberOfSteps);
  const climbsPerStep = Math.max(0, options.climbsPerStep);
  const targetIndex = getTargetGradeIndex(options.targetGrade, grades);
  const startIndex = targetIndex >= 0 ? Math.max(0, targetIndex - stepCount + 1) : -1;
  let currentIndex = slots.length;

  const descending = options.descending === true;

  for (let position = 0; position < stepCount; position++) {
    // Steps are built easiest first; a descending ladder walks them in reverse.
    const step = descending ? stepCount - 1 - position : position;
    const resolveGrade = () => {
      if (step === stepCount - 1) {
        return options.targetGrade;
      }
      if (targetIndex >= 0) {
        return grades[Math.min(targetIndex, startIndex + step)].difficulty_id;
      }
      return options.targetGrade - (stepCount - step - 1);
    };
    const grade = resolveGrade();

    for (let climb = 0; climb < climbsPerStep; climb++) {
      const resolveSection2 = () => {
        if (step === stepCount - 1) {
          return 'peak' as const;
        }
        if (descending) {
          return 'decreasing' as const;
        }
        return 'increasing' as const;
      };
      slots.push({
        grade,
        section: resolveSection2(),
        index: currentIndex++,
      });
    }
  }

  return withWarmUp(options, slots, grades);
};

// The warm-up, then `climbCount` main-set slots all at the target grade.
const generateFlatPlan = (
  targetGrade: number,
  warmUp: WarmUpType,
  climbCount: number,
  grades: GeneratorGradeScale,
): PlannedClimbSlot[] => {
  const slots: PlannedClimbSlot[] = [];

  slots.push(...generateWarmUp(targetGrade, warmUp, grades));

  const mainStartIndex = slots.length;

  for (let i = 0; i < climbCount; i++) {
    slots.push({
      grade: targetGrade,
      section: 'main',
      index: mainStartIndex + i,
    });
  }

  return slots;
};

export const generateGradeFocusPlan = (options: GradeFocusOptions, grades: GeneratorGradeScale): PlannedClimbSlot[] =>
  generateFlatPlan(options.targetGrade, options.warmUp, options.numberOfClimbs, grades);

/** One slot per climb at the target grade. The interval is pacing, not a slot (pacing.ts). */
export const generateOnTheMinutePlan = (options: OnTheMinuteOptions, grades: GeneratorGradeScale): PlannedClimbSlot[] =>
  generateFlatPlan(options.targetGrade, options.warmUp, options.numberOfClimbs, grades);

/**
 * One slot per set at the target grade: a set is one climb. Reps are not slots
 * either: they are the ticks logged on that climb's one queue item.
 */
export const generateFourByFourPlan = (options: FourByFourOptions, grades: GeneratorGradeScale): PlannedClimbSlot[] =>
  generateFlatPlan(options.targetGrade, options.warmUp, options.sets, grades);

/** One slot per climb at the target grade. Attempts stay on one queued climb, so they are not slots either. */
export const generateLimitBoulderingPlan = (
  options: LimitBoulderingOptions,
  grades: GeneratorGradeScale,
): PlannedClimbSlot[] => generateFlatPlan(options.targetGrade, options.warmUp, options.numberOfClimbs, grades);

export const generateWorkoutPlan = (options: GeneratorOptions, grades: GeneratorGradeScale): PlannedClimbSlot[] => {
  switch (options.type) {
    case 'volume':
      return generateVolumePlan(options, grades);
    case 'pyramid':
      return generatePyramidPlan(options, grades);
    case 'ladder':
      return generateLadderPlan(options, grades);
    case 'gradeFocus':
      return generateGradeFocusPlan(options, grades);
    case 'onTheMinute':
      return generateOnTheMinutePlan(options, grades);
    case 'fourByFour':
      return generateFourByFourPlan(options, grades);
    case 'limitBouldering':
      return generateLimitBoulderingPlan(options, grades);
    default: {
      // Exhaustiveness check — a new WorkoutType variant fails to compile
      // here rather than silently emitting an empty plan.
      const _exhaustive: never = options;
      void _exhaustive;
      return [];
    }
  }
};

export type GroupedSlots = {
  section: PlannedClimbSlot['section'];
  slots: PlannedClimbSlot[];
};

export const groupSlotsBySection = (slots: PlannedClimbSlot[]): GroupedSlots[] => {
  const groups: GroupedSlots[] = [];
  let currentSection: PlannedClimbSlot['section'] | null = null;
  let currentGroup: PlannedClimbSlot[] = [];

  for (const slot of slots) {
    if (slot.section !== currentSection) {
      if (currentSection && currentGroup.length > 0) {
        groups.push({ section: currentSection, slots: [...currentGroup] });
      }
      currentSection = slot.section;
      currentGroup = [slot];
    } else {
      currentGroup.push(slot);
    }
  }

  if (currentSection && currentGroup.length > 0) {
    groups.push({ section: currentSection, slots: currentGroup });
  }

  return groups;
};

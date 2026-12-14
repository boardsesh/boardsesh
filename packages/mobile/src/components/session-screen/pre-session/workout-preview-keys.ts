// What names a workout preview and its rows: the keys that decide when the
// preview rebuilds and which rows a rebuild keeps, and the filters and angle
// each planned slot is fetched with.
import type { StagedSlot, WorkoutBlockSpec, WorkoutPlan } from '@boardsesh/playlist-generator';
import type { ClimbQueueItem } from '@boardsesh/queue';
import type { UserBoard } from '@boardsesh/shared-schema';
import { fetchFilters, filtersSignature, type PreviewItem, type PreviewSlot } from './workout-preview-pool';
import { hasWorkoutBlocks, type GeneratorSelection, type WorkoutBlock } from './workout-blocks';

/** A planned slot, with the filters its stage's climbs are fetched with. */
export type FilteredStagedSlot = StagedSlot & Pick<PreviewSlot, 'filters' | 'angle'>;

/**
 * Stamps every slot with the filters and board angle its stage's climbs are
 * fetched with, so the pools can key and fetch by them. The run keeps the stage's own filters.
 */
export function withStageFilters(
  slots: readonly StagedSlot[],
  workoutPlan: WorkoutPlan,
  isAuthenticated: boolean,
): FilteredStagedSlot[] {
  const stageById = new Map(workoutPlan.stages.map((stage) => [stage.id, stage]));
  return slots.map((slot) => {
    const stage = stageById.get(slot.stageId);
    const filtered: FilteredStagedSlot = { ...slot, filters: fetchFilters(stage?.filters, isAuthenticated) };
    // Left off without a Set angle block, so the pool keys stay what they were.
    if (stage?.angle !== undefined) {
      filtered.angle = stage.angle;
    }
    return filtered;
  });
}

/** Each slot's place within its own stage, by slot index: 0 for the stage's first slot. */
function positionsInStage(slots: readonly StagedSlot[]): Map<number, number> {
  const countByStageId = new Map<string, number>();
  const positionBySlotIndex = new Map<number, number>();
  for (const slot of slots) {
    const position = countByStageId.get(slot.stageId) ?? 0;
    countByStageId.set(slot.stageId, position + 1);
    positionBySlotIndex.set(slot.index, position);
  }
  return positionBySlotIndex;
}

/**
 * Names a block with the settings that shape its slots, and its filters: equal
 * names plan the same climbs, so a rebuild keeps their rows. A 4x4's reps per
 * set or a rest length are not in it, so changing one keeps the climbs.
 */
export function blockRowKey(block: WorkoutBlock): string {
  return `${block.id}|${getBlockSlotKey(block)}`;
}

/**
 * Each stage's row key: its block's (`blockRowKey`), plus the angle a Set angle
 * block before it set, so a new angle never keeps rows picked at the old one.
 * Set angle blocks make no stage, so the rest pair with the stages in order.
 */
export function rowKeysByStageId(workoutPlan: WorkoutPlan, blocks: readonly WorkoutBlock[]): Map<string, string> {
  const stagedBlocks = blocks.filter((block) => block.kind !== 'setAngle');
  return new Map(
    workoutPlan.stages.map((stage, position) => {
      const rowKey = blockRowKey(stagedBlocks[position]);
      return [stage.id, stage.angle === undefined ? rowKey : `${rowKey}@${stage.angle}`];
    }),
  );
}

/**
 * The rows a rebuild can keep: for each new slot, the row the same slot of the
 * same unchanged block showed before (`selectItemsFromPools` checks it still fits).
 */
export function keptRowsFor(
  plan: readonly StagedSlot[],
  rowKeyByStageId: ReadonlyMap<string, string>,
  previousPlan: readonly StagedSlot[],
  previousRowKeyByStageId: ReadonlyMap<string, string>,
  previousItems: readonly PreviewItem[],
): Array<ClimbQueueItem | undefined> {
  const previousPositions = positionsInStage(previousPlan);
  const previousByRowSlot = new Map<string, ClimbQueueItem>();
  for (const { slot, item } of previousItems) {
    const rowKey = slot.stageId === undefined ? undefined : previousRowKeyByStageId.get(slot.stageId);
    const position = previousPositions.get(slot.index);
    if (rowKey !== undefined && position !== undefined) {
      previousByRowSlot.set(`${rowKey}#${position}`, item);
    }
  }
  const positions = positionsInStage(plan);
  return plan.map((slot) => {
    const rowKey = rowKeyByStageId.get(slot.stageId);
    const position = positions.get(slot.index);
    return rowKey === undefined || position === undefined ? undefined : previousByRowSlot.get(`${rowKey}#${position}`);
  });
}

// The settings that change a block's slots: equal keys plan the same grades.
// The filter copies inside a workout block's options are left out: the block's
// own `filters` are the ones its climbs are fetched with.
function getBlockSlotSettingsKey(block: WorkoutBlockSpec): string {
  if (block.kind === 'setAngle') {
    return `setAngle:${block.angle}`;
  }
  if (block.kind === 'warmUp') {
    return `warmUp:${block.warmUpType}${block.targetGrade ? `:${block.targetGrade}` : ''}`;
  }
  const { options } = block;
  const commonKey = `${options.type}:${options.targetGrade}`;

  switch (options.type) {
    case 'volume':
      return `${commonKey}:${options.mainSetClimbs}:${options.mainSetVariability}`;
    case 'pyramid':
      // ':same' only when the way down repeats the way up, so every existing key stays as it was.
      return `${commonKey}:${options.numberOfSteps}:${options.climbsPerStep}${options.repeatOnWayDown === true ? ':same' : ''}`;
    case 'ladder':
      // ':down' only when hardest first, so every existing key stays as it was.
      return `${commonKey}:${options.numberOfSteps}:${options.climbsPerStep}${options.descending === true ? ':down' : ''}`;
    case 'gradeFocus':
    case 'onTheMinute':
    case 'limitBouldering':
      return `${commonKey}:${options.numberOfClimbs}`;
    case 'fourByFour':
      return `${commonKey}:${options.sets}`;
  }
}

// Every setting of a block. Past the slot settings, a timed block's reps and
// rests shape the run Start hands over, so they rebuild the preview too;
// `blockRowKey` leaves them out, so its rows survive the rebuild.
function getBlockSettingsKey(block: WorkoutBlockSpec): string {
  const slotKey = getBlockSlotSettingsKey(block);
  if (block.kind !== 'workout') {
    return slotKey;
  }
  const { options } = block;

  switch (options.type) {
    case 'volume':
    case 'pyramid':
    case 'ladder':
    case 'gradeFocus':
      return slotKey;
    case 'onTheMinute':
      return `${slotKey}:${options.intervalSeconds}`;
    case 'fourByFour':
      return `${slotKey}:${options.repsPerSet}:${options.restBetweenRepsSeconds}:${options.restBetweenSetsSeconds}`;
    case 'limitBouldering':
      return `${slotKey}:${options.restSeconds}`;
  }
}

function getBlockGenerationKey(block: WorkoutBlock): string {
  return `${getBlockSettingsKey(block)}/${filtersSignature(block.filters)}`;
}

/** A block's slot settings and filters: what its rows' climbs depend on. */
export function getBlockSlotKey(block: WorkoutBlock): string {
  return `${getBlockSlotSettingsKey(block)}/${filtersSignature(block.filters)}`;
}

export function getSelectionGenerationKey(selection: GeneratorSelection): string {
  if (!hasWorkoutBlocks(selection)) {
    return 'off';
  }
  // Every block in run order: adding, removing or moving one, or changing its
  // filters, rebuilds the preview.
  return selection.blocks.map(getBlockGenerationKey).join('+');
}

export function getBoardGenerationKey(board: UserBoard | null): string {
  return board ? `${board.boardType}:${board.layoutId}:${board.sizeId}:${board.setIds}:${board.angle}` : 'none';
}

/** Empty with the preference off, so the keys are what they were before the grade source existed. */
export function gradeSourceKeySuffix(boardseshGrades: boolean): string {
  return boardseshGrades ? '|boardsesh-grades' : '';
}

export function getPreviewGenerationKey(
  selection: GeneratorSelection,
  board: UserBoard | null,
  isAuthenticated: boolean,
  boardseshGrades: boolean,
): string {
  const authKey = isAuthenticated ? 'authenticated' : 'anonymous';
  return `${getSelectionGenerationKey(selection)}|${getBoardGenerationKey(board)}|${authKey}${gradeSourceKeySuffix(boardseshGrades)}`;
}

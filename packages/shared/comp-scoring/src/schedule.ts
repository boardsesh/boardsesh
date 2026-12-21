/** Used when a category has no expected length and no next planned start to measure against. */
export const DEFAULT_CATEGORY_DURATION_MS = 60 * 60 * 1000;

export interface CategoryScheduleInput {
  categoryId: string;
  /** Epoch milliseconds, like every time here. */
  plannedStartAt: number | null;
  startedAt: number | null;
  finishedAt: number | null;
  /**
   * How long the category is expected to run. Defaults to the gap before the
   * next category's planned start (less the changeover), then to
   * `defaultDurationMs`.
   */
  expectedDurationMs?: number | null;
}

export interface ScheduleOptions {
  now: number;
  /** Gap between one category finishing and the next starting. Default 0. */
  changeoverMs?: number;
  defaultDurationMs?: number;
}

export interface CategoryScheduleEstimate {
  categoryId: string;
  /** Null when there is no planned start and nothing before it to follow. */
  startAt: number | null;
  startIsActual: boolean;
  finishAt: number | null;
  finishIsActual: boolean;
}

function isUsableDuration(durationMs: number | null | undefined): durationMs is number {
  return typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0;
}

function expectedDuration(
  category: CategoryScheduleInput,
  next: CategoryScheduleInput | undefined,
  changeoverMs: number,
  defaultDurationMs: number,
): number {
  if (isUsableDuration(category.expectedDurationMs)) {
    return category.expectedDurationMs;
  }
  if (category.plannedStartAt !== null && next && next.plannedStartAt !== null) {
    return Math.max(0, next.plannedStartAt - category.plannedStartAt - changeoverMs);
  }
  return defaultDurationMs;
}

/**
 * Start and finish times for categories that run back to back on one board,
 * given in running order. A category that has not started begins at the later
 * of its planned start and the previous category's finish (actual or
 * estimated) plus the changeover, and never before `now`: start times slip,
 * and this keeps up. A category running past its expected length is expected
 * to finish no earlier than `now`.
 */
export function estimateCategorySchedule(
  categories: readonly CategoryScheduleInput[],
  options: ScheduleOptions,
): CategoryScheduleEstimate[] {
  const { now } = options;
  const changeoverMs = isUsableDuration(options.changeoverMs) ? options.changeoverMs : 0;
  const defaultDurationMs = isUsableDuration(options.defaultDurationMs)
    ? options.defaultDurationMs
    : DEFAULT_CATEGORY_DURATION_MS;

  let previousFinishAt: number | null = null;
  return categories.map((category, index) => {
    const durationMs = expectedDuration(category, categories[index + 1], changeoverMs, defaultDurationMs);

    let startAt: number | null = category.startedAt;
    if (startAt === null) {
      const earliest: number[] = [];
      if (category.plannedStartAt !== null) {
        earliest.push(category.plannedStartAt);
      }
      if (previousFinishAt !== null) {
        earliest.push(previousFinishAt + changeoverMs);
      }
      startAt = earliest.length > 0 ? Math.max(...earliest, now) : null;
    }

    let finishAt: number | null = category.finishedAt;
    if (finishAt === null && startAt !== null) {
      finishAt = Math.max(startAt + durationMs, now);
    }

    previousFinishAt = finishAt;
    return {
      categoryId: category.categoryId,
      startAt,
      startIsActual: category.startedAt !== null,
      finishAt,
      finishIsActual: category.finishedAt !== null,
    };
  });
}

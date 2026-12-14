// How one fetch for a preview slot is keyed and run: the pool it fills (one per
// grade, filters and angle) and the context its search goes out with.
import type { PreviewFetchContext, PreviewFilters, PreviewSlot } from './workout-preview-pool';

/**
 * One string per distinct set of filters, so equal filters share a pool and
 * different ones never do. `skipSent`, `skipTried` and `onlyBenchmarks` are
 * added only when on, so the default filters keep the signature they had
 * before those existed.
 */
export function filtersSignature(filters: PreviewFilters | undefined): string {
  if (!filters) {
    return 'unfiltered';
  }
  const parts: Array<string | number | boolean> = [
    filters.minAscents,
    filters.minRating,
    filters.onlyTallClimbs,
    filters.onlyWideClimbs,
    filters.climbBias,
  ];
  if (filters.skipSent) {
    parts.push('skipSent');
  }
  if (filters.skipTried) {
    parts.push('skipTried');
  }
  if (filters.onlyBenchmarks) {
    parts.push('benchmarks');
  }
  return parts.join(':');
}

/** The pool a slot draws from: its grade, its filters and, when a Set angle block set one, its angle. */
export function poolKeyForSlot(slot: PreviewSlot): string {
  return `${slot.grade}|${filtersSignature(slot.filters)}${slot.angle === undefined ? '' : `@${slot.angle}`}`;
}

/**
 * The context one fetch for `slot` runs with: the slot's own filters, and the
 * board at the slot's angle when a Set angle block set one for its stage.
 */
export function slotFetchContext(ctx: PreviewFetchContext, slot: PreviewSlot): PreviewFetchContext {
  const slotCtx: PreviewFetchContext = { ...ctx, filters: slot.filters };
  if (slot.angle !== undefined && slot.angle !== ctx.board.angle) {
    slotCtx.board = { ...ctx.board, angle: slot.angle };
  }
  return slotCtx;
}

import { toggleHoldFilterType, type HoldFilterOption } from '@boardsesh/climb-filters';
import type { HoldFilterMode, HoldFilterType, HoldsFilter } from '@boardsesh/shared-schema';
import type { Spots } from '../../../lib/which-climb/board-line-up';
import type { BoardHoldTarget } from '../../../lib/create-board-holds';

/** Every hold that is marked in one way, to draw in one go. */
export type MarkLayer = { key: string; color: string; isExcluded: boolean; spots: Spots };

/** A hold that is marked as two things gets a smaller ring for the second. */
const SMALLER = 0.72;

export function markLayers(
  holds: readonly BoardHoldTarget[],
  marks: HoldsFilter,
  options: readonly HoldFilterOption[],
): MarkLayer[] {
  const layers = new Map<string, { color: string; isExcluded: boolean; spots: number[] }>();
  for (const { id, cx, cy, r } of holds) {
    const entry = marks[String(id)];
    const own = entry ? options.filter(({ type }) => entry[type]) : [];
    own.forEach(({ type, color }, index) => {
      const isExcluded = entry[type] === 'exclude';
      const key = `${type}:${isExcluded}`;
      const layer = layers.get(key) ?? { color, isExcluded, spots: [] };
      layer.spots.push(cx, cy, r * SMALLER ** index);
      layers.set(key, layer);
    });
  }
  return [...layers].map(([key, layer]) => ({ key, ...layer }));
}

/** A tap on a hold: marks it with what is chosen below, or takes that off again. */
export function toggleMark(marks: HoldsFilter, holdId: number, type: HoldFilterType, mode: HoldFilterMode) {
  const { [String(holdId)]: entry = {}, ...others } = marks;
  const next = toggleHoldFilterType(entry, type, mode);
  return Object.keys(next).length === 0 ? others : { ...others, [String(holdId)]: next };
}

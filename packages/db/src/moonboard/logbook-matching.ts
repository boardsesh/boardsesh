import { terminalCanonicalUuid } from './identity.js';
import type { ResolvedLogRow } from './logbook-catalogue.js';

/** A tick the climber already logged, with no logbook receipt yet. */
export type ExistingTick = {
  uuid: string;
  climb_uuid: string;
  angle: number;
  climbed_date: string;
  status: string;
  attempt_count: number;
};

/**
 * - `claim`: the tick agrees on status and attempts; it is relabelled as imported.
 * - `link`: the tick disagrees; it stays exactly as logged and only gets the receipt.
 * - `insert`: no free tick; the entry gets a new tick. `repeated` marks an entry
 *   whose group had ticks, all taken by other entries (a real repeat).
 */
export type TickMatch =
  | { action: 'claim'; tick: ExistingTick }
  | { action: 'link'; tick: ExistingTick }
  | { action: 'insert'; tick?: undefined; repeated: boolean };

const groupKey = (canonical: string, angle: number, date: string) => JSON.stringify([canonical, angle, date]);
const agrees = (tick: ExistingTick, { row }: ResolvedLogRow) =>
  tick.status === row.status && tick.attempt_count === row.attemptCount;

/**
 * Pair source entries with existing ticks on the same canonical climb, angle and
 * calendar day. Each group is decided as a whole, independent of input order:
 * entries in ascending source id, ticks in ascending uuid. Every tick takes at
 * most one entry, so no ascent is counted twice. An entry first takes a free
 * tick that agrees with it, then the lowest free tick; once the group's ticks
 * are taken, further entries are repeats and get ticks of their own.
 * Returns one match per resolved entry, in the same order.
 */
export function matchExistingTicks(
  resolved: readonly ResolvedLogRow[],
  ticks: readonly ExistingTick[],
  byAlias: ReadonlyMap<string, string>,
): TickMatch[] {
  const ticksByGroup = new Map<string, ExistingTick[]>();
  for (const tick of [...ticks].sort((left, right) => (left.uuid < right.uuid ? -1 : 1))) {
    const canonical = terminalCanonicalUuid(tick.climb_uuid, byAlias);
    if (!canonical) {
      continue;
    }
    const key = groupKey(canonical, tick.angle, tick.climbed_date);
    ticksByGroup.set(key, [...(ticksByGroup.get(key) ?? []), tick]);
  }
  const entriesByGroup = new Map<string, number[]>();
  resolved.forEach(({ row, canonical }, index) => {
    const key = groupKey(canonical, row.angle, row.climbedAt.slice(0, 10));
    entriesByGroup.set(key, [...(entriesByGroup.get(key) ?? []), index]);
  });
  const matches: TickMatch[] = resolved.map(() => ({ action: 'insert', repeated: false }));
  for (const [key, entryIndexes] of entriesByGroup) {
    const groupTicks = ticksByGroup.get(key) ?? [];
    if (!groupTicks.length) {
      continue;
    }
    const sourceOrder = [...entryIndexes].sort(
      (left, right) => Number(resolved[left].row.entryId) - Number(resolved[right].row.entryId),
    );
    const taken = new Set<string>();
    const unmatched: number[] = [];
    for (const index of sourceOrder) {
      const tick = groupTicks.find((candidate) => !taken.has(candidate.uuid) && agrees(candidate, resolved[index]));
      if (tick) {
        taken.add(tick.uuid);
        matches[index] = { action: 'claim', tick };
      } else {
        unmatched.push(index);
      }
    }
    for (const index of unmatched) {
      const tick = groupTicks.find((candidate) => !taken.has(candidate.uuid));
      if (tick) {
        taken.add(tick.uuid);
        matches[index] = { action: 'link', tick };
      } else {
        matches[index] = { action: 'insert', repeated: true };
      }
    }
  }
  return matches;
}

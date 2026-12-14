import { terminalCanonicalUuid } from './identity.js';
import type { ResolvedLogRow, WaitingLogRow } from './logbook-catalogue.js';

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
 * - `claim`: the tick agrees on status and attempts.
 * - `link`: the tick disagrees on attempts (same status), or, on a day with a
 *   single entry, is a flash for a send or a send for a flash; the climber's
 *   version is kept.
 * - `insert`: the entry gets a new tick. `reason` says why no tick stood for it:
 *   `none` (no tick that day), `repeat` (no free tick it may pair with) or
 *   `other_kind` (only ticks of the other kind were free, so a send is never
 *   hidden behind an attempt, nor an attempt behind a send).
 */
export type TickMatch =
  | { action: 'claim'; tick: ExistingTick }
  | { action: 'link'; tick: ExistingTick }
  | { action: 'insert'; tick?: undefined; reason: 'none' | 'repeat' | 'other_kind' };

const groupKey = (canonical: string, angle: number, date: string) => JSON.stringify([canonical, angle, date]);
const agrees = (tick: ExistingTick, { row }: ResolvedLogRow) =>
  tick.status === row.status && tick.attempt_count === row.attemptCount;
const sameStatus = (tick: ExistingTick, { row }: ResolvedLogRow) => tick.status === row.status;
const sameKind = (tick: ExistingTick, { row }: ResolvedLogRow) =>
  (tick.status === 'attempt') === (row.status === 'attempt');

/**
 * Pair source entries with existing ticks on the same canonical climb, angle and
 * calendar day. Each group is decided as a whole, independent of input order:
 * entries in ascending source id, ticks in ascending uuid. Every tick takes at
 * most one entry, so no ascent is counted twice. Entries first take free ticks
 * that agree on status and attempts, then free ticks with the same status
 * (flash, send or attempt), each pass in source-id order over the whole group.
 * A day with a single entry may also pair a flash with a send. Any entry left
 * gets a tick of its own, so a repeat is never merged or dropped.
 *
 * `known` is every entry of the snapshot the catalogue can place, including
 * those already receipted in an earlier run. It decides whether a day has a
 * single entry, so a retry after a catalogue gap closes decides the same as a
 * run that had every entry at once. `waiting` is every entry the catalogue
 * cannot place yet. One may join a day later, so a day it could join is never
 * treated as a single entry: with a known canonical climb, only its own day;
 * without one, every day on that date and angle. Only `resolved` (the pending
 * entries) are matched and written. Returns one match per resolved entry, in
 * the same order.
 */
export function matchExistingTicks(
  resolved: readonly ResolvedLogRow[],
  ticks: readonly ExistingTick[],
  byAlias: ReadonlyMap<string, string>,
  known: readonly ResolvedLogRow[] = resolved,
  waiting: readonly WaitingLogRow[] = [],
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
  const entryKey = ({ row, canonical }: ResolvedLogRow) => groupKey(canonical, row.angle, row.climbedAt.slice(0, 10));
  const dayKey = (angle: number, date: string) => JSON.stringify([angle, date]);
  const waitingGroups = new Set<string>();
  const waitingDays = new Set<string>();
  for (const { row, canonical } of waiting) {
    if (canonical) {
      waitingGroups.add(entryKey({ row, canonical }));
    } else {
      waitingDays.add(dayKey(row.angle, row.climbedAt.slice(0, 10)));
    }
  }
  const entriesByGroup = new Map<string, number[]>();
  resolved.forEach((entry, index) => {
    const key = entryKey(entry);
    entriesByGroup.set(key, [...(entriesByGroup.get(key) ?? []), index]);
  });
  const knownIds = new Map<string, Set<string>>();
  for (const entry of [...known, ...resolved]) {
    const key = entryKey(entry);
    knownIds.set(key, (knownIds.get(key) ?? new Set()).add(entry.row.entryId));
  }
  const matches: TickMatch[] = resolved.map(() => ({ action: 'insert', reason: 'none' }));
  for (const [key, entryIndexes] of entriesByGroup) {
    const groupTicks = ticksByGroup.get(key) ?? [];
    if (!groupTicks.length) {
      continue;
    }
    const sourceOrder = [...entryIndexes].sort(
      (left, right) => Number(resolved[left].row.entryId) - Number(resolved[right].row.entryId),
    );
    const taken = new Set<string>();
    // Each pass runs over the whole group before the next, so a looser pair
    // never takes a tick a stricter pair elsewhere in the group needed.
    const passes: [(tick: ExistingTick, entry: ResolvedLogRow) => boolean, 'claim' | 'link'][] = [
      [agrees, 'claim'],
      [sameStatus, 'link'],
    ];
    // A flash and a send stand for each other only when the day has a single
    // entry, counting receipted ones and any waiting entry that may join it; in
    // a repeat group that would lose the flash or a send, in whichever run.
    // If the waiting entry later lands on another climb, the entry here keeps
    // its own tick and a tick it could have linked to stays native: a stray
    // tick, never a lost flash.
    const { row: first } = resolved[entryIndexes[0]];
    const mayGrow = waitingGroups.has(key) || waitingDays.has(dayKey(first.angle, first.climbedAt.slice(0, 10)));
    if (knownIds.get(key)?.size === 1 && !mayGrow) {
      passes.push([sameKind, 'link']);
    }
    let unmatched = sourceOrder;
    for (const [fits, action] of passes) {
      const stillUnmatched: number[] = [];
      for (const index of unmatched) {
        const tick = groupTicks.find((candidate) => !taken.has(candidate.uuid) && fits(candidate, resolved[index]));
        if (tick) {
          taken.add(tick.uuid);
          matches[index] = { action, tick };
        } else {
          stillUnmatched.push(index);
        }
      }
      unmatched = stillUnmatched;
    }
    for (const index of unmatched) {
      const free = groupTicks.filter((candidate) => !taken.has(candidate.uuid));
      const otherKindOnly = free.length > 0 && !free.some((candidate) => sameKind(candidate, resolved[index]));
      matches[index] = { action: 'insert', reason: otherKindOnly ? 'other_kind' : 'repeat' };
    }
  }
  return matches;
}

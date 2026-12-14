import { HOLDSETUP_TO_LAYOUT, terminalCanonicalUuid } from './identity.js';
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

type Entry = { row: ResolvedLogRow['row'] };
/** `index` points into `resolved`; `dayWide` marks a waiting entry with no catalogue climb. */
type Candidate = Entry & { index?: number; dayWide?: boolean };
const bySourceId = (left: Entry, right: Entry) => Number(left.row.entryId) - Number(right.row.entryId);
const groupKey = (canonical: string, angle: number, date: string) => JSON.stringify([canonical, angle, date]);
type Fits = (tick: ExistingTick, entry: Entry) => boolean;
const agrees: Fits = (tick, { row }) => tick.status === row.status && tick.attempt_count === row.attemptCount;
const sameStatus: Fits = (tick, { row }) => tick.status === row.status;
const sameKind: Fits = (tick, { row }) => (tick.status === 'attempt') === (row.status === 'attempt');

/** A waiting entry; `receipted` when it already has its tick from an earlier run. */
export type WaitingEntry = WaitingLogRow & { receipted?: boolean };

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
 * cannot place yet. One may join a day later, on its own layout only: with a
 * known canonical climb, only its own day; without one, every day on that
 * layout, date and angle. A day it could join is never treated as a single
 * entry, and before a pending entry links to a tick that disagrees on attempts,
 * each unreceipted waiting entry that could join takes, as a placeholder, the
 * tick it would take in a run with every entry, so the retry finds it free.
 * An entry lands on one climb, so one without a canonical climb holds a tick on
 * at most one of those days: the first, in canonical group order.
 * Only `resolved` (the pending entries) are matched and written. Returns one
 * match per resolved entry, in the same order.
 */
export function matchExistingTicks(
  resolved: readonly ResolvedLogRow[],
  ticks: readonly ExistingTick[],
  byAlias: ReadonlyMap<string, string>,
  known: readonly ResolvedLogRow[] = resolved,
  waiting: readonly WaitingEntry[] = [],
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
  // A canonical climb sits on one layout, so an entry joins a group only on
  // the layout of its own hold setup.
  const layoutGroupKey = (entry: ResolvedLogRow) =>
    JSON.stringify([entryKey(entry), HOLDSETUP_TO_LAYOUT[entry.row.setup]]);
  const dayKey = ({ row }: Entry) =>
    JSON.stringify([HOLDSETUP_TO_LAYOUT[row.setup], row.angle, row.climbedAt.slice(0, 10)]);
  const waitingByGroup = new Map<string, WaitingEntry[]>();
  const waitingByDay = new Map<string, WaitingEntry[]>();
  for (const entry of waiting) {
    const [byKey, key] = entry.canonical
      ? [waitingByGroup, layoutGroupKey({ row: entry.row, canonical: entry.canonical })]
      : [waitingByDay, dayKey(entry)];
    byKey.set(key, [...(byKey.get(key) ?? []), entry]);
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
  // Entry ids of waiting entries without a canonical climb that already hold a
  // tick in an earlier group. Groups run in key order, so the choice does not
  // depend on input order.
  const heldDayWide = new Set<string>();
  const groups = [...entriesByGroup].sort(([left], [right]) => (left < right ? -1 : 1));
  for (const [key, entryIndexes] of groups) {
    const groupTicks = ticksByGroup.get(key) ?? [];
    if (!groupTicks.length) {
      continue;
    }
    const first = resolved[entryIndexes[0]];
    const ownDay = waitingByGroup.get(layoutGroupKey(first)) ?? [];
    const dayWide = waitingByDay.get(dayKey(first)) ?? [];
    const mayJoin = [...ownDay, ...dayWide];
    // Pending entries are indexes into `resolved`; placeholders stand for
    // waiting entries and only hold the tick they would take.
    const placeholders: Candidate[] = [
      ...ownDay.filter(({ receipted }) => !receipted),
      ...dayWide
        .filter(({ receipted, row }) => !receipted && !heldDayWide.has(row.entryId))
        .map(({ row }) => ({ row, dayWide: true })),
    ];
    const pending = entryIndexes.map((index) => ({ row: resolved[index].row, index }));
    const taken = new Set<string>();
    // The exact tick held by the group's only unreceipted placeholder, when that
    // placeholder has no catalogue climb.
    let reserved: ExistingTick | undefined;
    const take = (entries: readonly Candidate[], fits: Fits, action: 'claim' | 'link') => {
      const left: Candidate[] = [];
      for (const entry of [...entries].sort(bySourceId)) {
        const tick = groupTicks.find((candidate) => !taken.has(candidate.uuid) && fits(candidate, entry));
        if (!tick) {
          left.push(entry);
          continue;
        }
        taken.add(tick.uuid);
        if (entry.index !== undefined) {
          matches[entry.index] = { action, tick };
        }
        if (entry.dayWide) {
          heldDayWide.add(entry.row.entryId);
          if (fits === agrees && placeholders.length === 1) {
            reserved = tick;
          }
        }
      }
      return left;
    };
    // Each pass runs over the whole group before the next, so a looser pair
    // never takes a tick a stricter pair elsewhere in the group needed.
    // Placeholders take part in every pass in source-id order, as their entries
    // would in a run with every entry, so a retry adds the same counts.
    let unmatched = take(take([...pending, ...placeholders], agrees, 'claim'), sameStatus, 'link');
    // A flash and a send stand for each other only when the day has a single
    // entry, counting receipted ones and any waiting entry that may join it; in
    // a repeat group that would lose the flash or a send, in whichever run.
    // If the waiting entry later lands on another climb, the entry here keeps
    // its own tick and a tick it could have linked to stays native: a stray
    // tick, never a lost flash.
    if (knownIds.get(key)?.size === 1 && !mayJoin.length) {
      unmatched = take(unmatched, sameKind, 'link');
    }
    // When the only unreceipted placeholder has no catalogue climb and holds an
    // exact tick, the first pending entry that would otherwise insert with that
    // status and count claims it instead. The placeholder still counts as
    // holding a tick, so it holds none on a later day. If its problem turns out
    // to be this climb, the retry inserts its own tick, so the totals match a
    // run with every entry; if it becomes another climb, the day keeps one tick
    // instead of a stray native duplicate beside the pending entry's own.
    const exact = reserved;
    const heir = exact && unmatched.find((entry) => entry.index !== undefined && agrees(exact, entry));
    if (exact && heir?.index !== undefined) {
      matches[heir.index] = { action: 'claim', tick: exact };
      unmatched = unmatched.filter((entry) => entry !== heir);
    }
    for (const { index, row } of unmatched) {
      if (index === undefined) {
        continue;
      }
      const free = groupTicks.filter((candidate) => !taken.has(candidate.uuid));
      const otherKindOnly = free.length > 0 && !free.some((candidate) => sameKind(candidate, { row }));
      matches[index] = { action: 'insert', reason: otherKindOnly ? 'other_kind' : 'repeat' };
    }
  }
  return matches;
}

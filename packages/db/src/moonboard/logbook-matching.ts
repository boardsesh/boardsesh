import { catalogClimbUuid, HOLDSETUP_TO_LAYOUT, legacyCatalogClimbUuid, terminalCanonicalUuid } from './identity.js';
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
/**
 * `index` points into `resolved`; `dayWide` marks a waiting entry with no
 * catalogue climb; `slot` is the source id whose place it takes in a pass.
 */
type Candidate = Entry & { index?: number; dayWide?: boolean; slot?: string };
const bySourceId = (left: Entry, right: Entry) => Number(left.row.entryId) - Number(right.row.entryId);
const bySlot = (left: Candidate, right: Candidate) =>
  Number(left.slot ?? left.row.entryId) - Number(right.slot ?? right.row.entryId);
const groupKey = (canonical: string, angle: number, date: string) => JSON.stringify([canonical, angle, date]);
type Fits = (tick: ExistingTick, entry: Entry) => boolean;
const agrees: Fits = (tick, { row }) => tick.status === row.status && tick.attempt_count === row.attemptCount;
const sameStatus: Fits = (tick, { row }) => tick.status === row.status;
const sameKind: Fits = (tick, { row }) => (tick.status === 'attempt') === (row.status === 'attempt');
/**
 * Whether the tick is still on the entry's own problem: its catalogue uuid, or
 * the per-angle uuid older catalogue climbs carried. Two problems can share one
 * canonical climb (a method variant and its twin), and this tells their ticks
 * apart.
 */
const onOwnProblem: Fits = (tick, { row }) =>
  tick.climb_uuid === catalogClimbUuid({ id: row.problemId }) ||
  tick.climb_uuid === legacyCatalogClimbUuid({ id: row.problemId, angle: row.angle });

/** A waiting entry; `receipted` when it already has its tick from an earlier run. */
export type WaitingEntry = WaitingLogRow & { receipted?: boolean };

/**
 * Pair source entries with existing ticks on the same canonical climb, angle and
 * calendar day. Each group is decided as a whole, independent of input order:
 * entries in ascending source id, ticks in ascending uuid. Every tick takes at
 * most one entry, so no ascent is counted twice. Entries first take free ticks
 * that agree on status and attempts, then free ticks with the same status
 * (flash, send or attempt), each pass in source-id order over the whole group.
 * Source-id order decides which entries pair in a pass. Among the ticks that
 * fit equally, an entry first takes one still on its own problem (see
 * `onOwnProblem`), so a variant's entry and its twin's keep their own ticks;
 * the rest take free ticks in uuid order.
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
 * One without a canonical climb takes an agreeing tick only after the pending
 * entries have claimed theirs. When entries with higher source ids (pending, or
 * waiting with a known canonical climb) claimed the agreeing ticks it would have
 * taken first, it takes the place in the later passes of the one a run with
 * every entry would push out of the agreeing pass: the highest-id such claimer
 * not already pushed out. The two agree on status and attempts, so it takes the
 * tick that entry would have taken in a run with every entry, or none.
 * The retry runs a landed entry at its own source id and no longer knows whose
 * place it took, so its attempt totals match a run with every entry only when
 * one waiting entry could join the day. With several, they can differ.
 * An entry lands on one climb, so one without a canonical climb holds a tick on
 * at most one of those days: the first, in canonical group order, where it
 * takes or yields an agreeing tick or takes a tick with the same status.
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
    // Which candidate took each tick, so a yielded exact tick can be traced.
    const holders = new Map<string, Candidate>();
    const take = (entries: readonly Candidate[], fits: Fits, action: 'claim' | 'link') => {
      const left: Candidate[] = [];
      // Which entries pair: each in source-id order takes the first free tick
      // that fits, as before any tick knew its problem.
      const firstFit = new Map<Candidate, ExistingTick>();
      for (const entry of [...entries].sort(bySlot)) {
        const held = new Set(firstFit.values());
        const tick = groupTicks.find(
          (candidate) => !taken.has(candidate.uuid) && !held.has(candidate) && fits(candidate, entry),
        );
        if (tick) {
          firstFit.set(entry, tick);
        } else {
          left.push(entry);
        }
      }
      // Which ticks they take: first, in source-id order, a fitting tick still
      // on the entry's own problem; then the rest in uuid order. Every fit here
      // depends only on status and attempts, so entries that compete for a
      // tick fit the same ticks and the same entries still pair. Should a
      // future fit break that, the first-fit pairing stands.
      const paired = [...firstFit.keys()];
      const chosen = new Map<Candidate, ExistingTick>();
      const pick = (entry: Candidate, ownProblemOnly: boolean) => {
        const held = new Set(chosen.values());
        return groupTicks.find(
          (candidate) =>
            !taken.has(candidate.uuid) &&
            !held.has(candidate) &&
            fits(candidate, entry) &&
            (!ownProblemOnly || onOwnProblem(candidate, entry)),
        );
      };
      for (const ownProblemOnly of [true, false]) {
        for (const entry of paired) {
          const tick = chosen.has(entry) ? undefined : pick(entry, ownProblemOnly);
          if (tick) {
            chosen.set(entry, tick);
          }
        }
      }
      const pairs = chosen.size === paired.length ? chosen : firstFit;
      for (const [entry, tick] of pairs) {
        taken.add(tick.uuid);
        holders.set(tick.uuid, entry);
        if (entry.index !== undefined) {
          matches[entry.index] = { action, tick };
        }
        if (entry.dayWide) {
          heldDayWide.add(entry.row.entryId);
        }
      }
      return left;
    };
    // Each pass runs over the whole group before the next, so a looser pair
    // never takes a tick a stricter pair elsewhere in the group needed.
    // A placeholder whose climb is known takes part in every pass in source-id
    // order, as its entry would in a run with every entry, so a retry adds the
    // same counts when it is the only waiting entry the day could join (a retry
    // with several runs each at its own source id). A placeholder with no catalogue climb may never land on this
    // climb, so it takes an agreeing tick only after the pending entries have
    // claimed theirs: a tick that agrees exactly is never left native beside a
    // pending entry's own copy of the same ascent. If entries with higher
    // source ids claimed the agreeing ticks it would have taken first, a run
    // with every entry would push the highest-id of them out of this pass.
    // From the same-status pass on it runs in that entry's source-id slot, so it
    // takes exactly the tick that entry would have taken, or none. Either way it
    // holds this day and no later one. Otherwise, from the same-status pass on,
    // it takes part in source-id order too.
    const sameDay = placeholders.filter(({ dayWide }) => !dayWide);
    const anyDay = placeholders.filter(({ dayWide }) => dayWide);
    const disagreeing = take([...pending, ...sameDay], agrees, 'claim');
    // Ticks whose claimer already gave its slot to a waiting entry.
    const yielded = new Set<string>();
    // The claim a run with every entry would push out for this waiting entry:
    // the highest-id claimer of an agreeing tick above it, pending or a
    // placeholder whose climb is known. One with no catalogue climb only took a
    // tick that was still free when every lower id had passed, so it never
    // qualifies. Waiting entries arrive in source-id order, so several take
    // those slots from the highest down, as the agreeing pass of a single run
    // would. That holds inside this run only: the retry runs each at its own id.
    const yieldedTo = (entry: Candidate) => {
      const claims: { tick: ExistingTick; holder: Candidate }[] = [];
      for (const candidate of groupTicks) {
        const holder = holders.get(candidate.uuid);
        if (yielded.has(candidate.uuid) || !agrees(candidate, entry) || !holder || holder.dayWide) {
          continue;
        }
        if (bySourceId(entry, holder) < 0) {
          claims.push({ tick: candidate, holder });
        }
      }
      return claims.sort((left, right) => bySourceId(right.holder, left.holder))[0];
    };
    for (const entry of take(anyDay, agrees, 'claim')) {
      const claim = yieldedTo(entry);
      if (!claim) {
        disagreeing.push(entry);
        continue;
      }
      yielded.add(claim.tick.uuid);
      heldDayWide.add(entry.row.entryId);
      disagreeing.push({ ...entry, slot: claim.holder.row.entryId });
    }
    let unmatched = take(disagreeing, sameStatus, 'link');
    // A flash and a send stand for each other only when the day has a single
    // entry, counting receipted ones and any waiting entry that may join it; in
    // a repeat group that would lose the flash or a send, in whichever run.
    // If the waiting entry later lands on another climb, the entry here keeps
    // its own tick and a tick it could have linked to stays native: a stray
    // tick, never a lost flash.
    if (knownIds.get(key)?.size === 1 && !mayJoin.length) {
      unmatched = take(unmatched, sameKind, 'link');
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

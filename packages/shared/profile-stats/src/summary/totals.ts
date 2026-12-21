import { getLayoutKey, sortLayoutKeys } from '../layouts';
import { climbKeyOf, isImportedTickOrigin, isSendStatus, type ProfileGradeRef } from './facts';
import { compareGradesHardestFirst, gradeOf } from './grade-scale';
import type { PreparedTick } from './prepared-tick';

// Headline numbers for a scope. A "send" is a DISTINCT climb sent (flash or
// send), whatever the angle and however often it was repeated — the
// `userProfileStats` definition (`count(distinct climb_uuid)` over non-attempt
// ticks). A session is a distinct `sessionKeyOf` among ALL ticks, attempts
// included: showing up counts, as on the activity heatmap and the week card.

export type ProfileTotals = {
  /** Every tick in scope, attempts included. */
  ticks: number;
  /** Distinct climbs sent. */
  sends: number;
  /** Distinct climbs with a flash in scope. */
  flashes: number;
  /** Distinct session keys among all ticks. */
  sessions: number;
  /** Distinct local days with any tick. */
  climbingDays: number;
  /** The hardest graded send (`hardestSendOf`), the latest one on a tie. */
  hardest: ProfileGradeRef | null;
  /** Some tick in scope was imported (Aurora, Kilter, JSON or MoonBoard) rather than logged here. */
  hasImportedTicks: boolean;
};

/** One row of the scope menu's board list: a board type and layout. */
export type ProfileBoardCount = {
  boardType: string;
  layoutId: number | null;
  sends: number;
  ticks: number;
};

export type ProfileAngleCount = {
  angle: number;
  sends: number;
  ticks: number;
};

/**
 * The hardest graded send (`compareGradesHardestFirst`: a shared-scale 6A/V3
 * beats a MoonBoard 6A/V2), the latest one on a tie (ticks arrive oldest first).
 */
export function hardestSendOf(ticks: readonly PreparedTick[]): ProfileGradeRef | null {
  let hardest: ProfileGradeRef | null = null;
  for (const { fact } of ticks) {
    const difficulty = gradeOf(fact);
    if (difficulty === null || !isSendStatus(fact.status)) {
      continue;
    }
    const candidate = { difficulty, boardType: fact.boardType };
    if (hardest === null || compareGradesHardestFirst(candidate, hardest) <= 0) {
      hardest = candidate;
    }
  }
  return hardest;
}

export function buildTotals(ticks: readonly PreparedTick[]): ProfileTotals {
  const sentClimbs = new Set<string>();
  const flashedClimbs = new Set<string>();
  const sessions = new Set<string>();
  const days = new Set<string>();
  let hasImportedTicks = false;
  for (const { fact, date, sessionKey } of ticks) {
    sessions.add(sessionKey);
    days.add(date);
    hasImportedTicks ||= isImportedTickOrigin(fact.origin);
    if (isSendStatus(fact.status)) {
      sentClimbs.add(climbKeyOf(fact));
    }
    if (fact.status === 'flash') {
      flashedClimbs.add(climbKeyOf(fact));
    }
  }
  return {
    ticks: ticks.length,
    sends: sentClimbs.size,
    flashes: flashedClimbs.size,
    sessions: sessions.size,
    climbingDays: days.size,
    hardest: hardestSendOf(ticks),
    hasImportedTicks,
  };
}

/** A group's sends and ticks, with its first tick to read the group's identity off. */
type CountTally = { first: PreparedTick; sentClimbs: Set<string>; ticks: number };

function tallyBy<Key>(ticks: readonly PreparedTick[], keyOf: (tick: PreparedTick) => Key): Map<Key, CountTally> {
  const tallies = new Map<Key, CountTally>();
  for (const tick of ticks) {
    const key = keyOf(tick);
    let tally = tallies.get(key);
    if (!tally) {
      tally = { first: tick, sentClimbs: new Set<string>(), ticks: 0 };
      tallies.set(key, tally);
    }
    tally.ticks += 1;
    if (isSendStatus(tick.fact.status)) {
      tally.sentClimbs.add(climbKeyOf(tick.fact));
    }
  }
  return tallies;
}

/**
 * Sends and ticks per board type and layout, in the profile's stable layout
 * order. The caller passes ticks filtered by period only, so the menu can show
 * what each board holds before the climber picks it.
 */
export function buildBoardCounts(ticks: readonly PreparedTick[]): ProfileBoardCount[] {
  const tallies = tallyBy(ticks, ({ fact }) => getLayoutKey(fact.boardType, fact.layoutId));
  return sortLayoutKeys([...tallies.keys()]).flatMap((layoutKey) => {
    const tally = tallies.get(layoutKey);
    if (!tally) {
      return [];
    }
    const { boardType, layoutId } = tally.first.fact;
    return [{ boardType, layoutId, sends: tally.sentClimbs.size, ticks: tally.ticks }];
  });
}

/** Sends and ticks per wall angle, shallowest first. A climb sent at two angles counts at both. */
export function buildAngleCounts(ticks: readonly PreparedTick[]): ProfileAngleCount[] {
  const tallies = tallyBy(ticks, ({ fact }) => fact.angle);
  return [...tallies.entries()]
    .map(([angle, tally]) => ({ angle, sends: tally.sentClimbs.size, ticks: tally.ticks }))
    .sort((left, right) => left.angle - right.angle);
}

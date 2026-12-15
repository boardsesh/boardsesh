import { climbKeyOf, compareCodePoints, isSendStatus, type ProfileTickFact } from './facts';
import type { PreparedTick } from './prepared-tick';

// The board a year was mostly on, read from the year's ticks the recap already holds. The unit is
// a board type and its layout ("Kilter Original"), the board type alone when the layout is not
// known. A spray wall is always its board type alone: its layout is one climber's wall, and its
// name lives on a row these facts do not carry, so it reads as "Spray wall" and never by id. A
// climb has one board type and one layout, so it counts on exactly one board and the boards' sends
// add up to the year's.

/** One board's sends in a year. `layoutId` is null when the board type alone is the unit. */
export type YearRecapBoardShare = { boardType: string; layoutId: number | null; sends: number };

/** The year's most climbed board with its own numbers, and every other board with a send. */
export type YearRecapTopBoard = YearRecapBoardShare & {
  /** Local days with any tick on it, attempts included. */
  climbingDays: number;
  /**
   * The angle with the most of its sends (a climb sent at two angles counts at both), the one sent
   * at most recently on a tie. Null for a spray wall, whose angle is set when it is built.
   */
  angle: number | null;
  /** Every send on it was at `angle`. */
  everySendAtAngle: boolean;
  /** Every other board with a send in the year, most climbed first. */
  others: YearRecapBoardShare[];
};

type BoardTally = {
  key: string;
  boardType: string;
  layoutId: number | null;
  climbs: Set<string>;
  days: Set<string>;
  lastSendMs: number;
  angles: Map<number, { climbs: Set<string>; lastSendMs: number }>;
};

/** A spray wall is its board type alone; any other board is its board type and layout. */
function unitOf(fact: Pick<ProfileTickFact, 'boardType' | 'layoutId'>): { boardType: string; layoutId: number | null } {
  return { boardType: fact.boardType, layoutId: fact.boardType === 'spray' ? null : fact.layoutId };
}

function tallyBoards(ticks: readonly PreparedTick[]): BoardTally[] {
  const tallies = new Map<string, BoardTally>();
  for (const tick of ticks) {
    const { boardType, layoutId } = unitOf(tick.fact);
    const key = `${boardType}\u0000${layoutId ?? ''}`;
    let tally = tallies.get(key);
    if (!tally) {
      tally = { key, boardType, layoutId, climbs: new Set(), days: new Set(), lastSendMs: 0, angles: new Map() };
      tallies.set(key, tally);
    }
    tally.days.add(tick.date);
    if (!isSendStatus(tick.fact.status)) {
      continue;
    }
    const climbKey = climbKeyOf(tick.fact);
    tally.climbs.add(climbKey);
    // Ticks arrive oldest first, so the last send seen is the latest.
    tally.lastSendMs = tick.climbedMs;
    const angle = tally.angles.get(tick.fact.angle) ?? { climbs: new Set<string>(), lastSendMs: 0 };
    angle.climbs.add(climbKey);
    angle.lastSendMs = tick.climbedMs;
    tally.angles.set(tick.fact.angle, angle);
  }
  return [...tallies.values()].filter((tally) => tally.climbs.size > 0);
}

/** Most sends first; then more climbing days, then the most recent send. */
function compareBoards(left: BoardTally, right: BoardTally): number {
  return (
    right.climbs.size - left.climbs.size ||
    right.days.size - left.days.size ||
    right.lastSendMs - left.lastSendMs ||
    compareCodePoints(left.key, right.key)
  );
}

function topAngleOf(tally: BoardTally): number | null {
  if (tally.boardType === 'spray') {
    return null;
  }
  let top: { angle: number; sends: number; lastSendMs: number } | null = null;
  for (const [angle, entry] of tally.angles) {
    const candidate = { angle, sends: entry.climbs.size, lastSendMs: entry.lastSendMs };
    if (
      top === null ||
      candidate.sends > top.sends ||
      (candidate.sends === top.sends && candidate.lastSendMs > top.lastSendMs) ||
      (candidate.sends === top.sends && candidate.lastSendMs === top.lastSendMs && candidate.angle > top.angle)
    ) {
      top = candidate;
    }
  }
  return top?.angle ?? null;
}

/** The year's most climbed board, or null when nothing was sent. `yearTicks` as `prepareTicks` orders them. */
export function buildYearTopBoard(yearTicks: readonly PreparedTick[]): YearRecapTopBoard | null {
  const [top, ...others] = tallyBoards(yearTicks).sort(compareBoards);
  if (!top) {
    return null;
  }
  const angle = topAngleOf(top);
  return {
    boardType: top.boardType,
    layoutId: top.layoutId,
    sends: top.climbs.size,
    climbingDays: top.days.size,
    angle,
    everySendAtAngle: angle !== null && top.angles.size === 1,
    others: others.map(({ boardType, layoutId, climbs }) => ({ boardType, layoutId, sends: climbs.size })),
  };
}

import { climbKeyOf, isSendStatus } from './facts';
import { buildGradePyramid, type GradePyramidRow } from './grade-pyramid';
import { gradeOf } from './grade-scale';
import type { PreparedTick } from './prepared-tick';
import { buildTopSends, type ProfileTopSend } from './top-sends';
import { buildTotals, type ProfileTotals } from './totals';

// The monthly recap: the month's sessions in date order, each with one grade
// tile per send. A month with fewer than RECAP_MIN_SENDS sends makes a thin
// story, so it becomes a "so far" recap of the climber's latest sends instead.

export const RECAP_MIN_SENDS = 10;
/** A "so far" recap shows at most this many tiles: the latest sends. */
export const RECAP_SO_FAR_MAX_TILES = 24;

export type RecapKind = 'full' | 'soFar';

/** One send. `boardType` labels the grade (MoonBoard reads its ids its own way). */
export type RecapTile = {
  /** The hardest grade the climb was sent at in the recap's ticks; null when ungraded. */
  difficulty: number | null;
  /** `flash` when any send of the climb in the recap's ticks was a flash. */
  status: 'flash' | 'send';
  boardType: string;
};

export type RecapSession = {
  /** `sessionKeyOf` of the session's ticks. */
  key: string;
  /** Local date of the session's first tick, `YYYY-MM-DD`. */
  date: string;
  /** ISO 8601 instant of the session's first tick. */
  startedAt: string;
  /** Every tick of the session in the recap's ticks, attempts included. */
  ticks: number;
  /** In the order they were first sent. Empty for a session of attempts or repeats only. */
  tiles: RecapTile[];
};

export type ProfileRecap = {
  /** The month the recap is for, `YYYY-MM`. */
  month: string;
  /**
   * `full`: the month's own ticks, every session in it (attempt-only ones
   * included), one tile per distinct climb sent that month.
   * `soFar`: all-time ticks; only the sessions holding the latest
   * RECAP_SO_FAR_MAX_TILES tiles.
   */
  kind: RecapKind;
  /** Totals of the ticks the recap is built from: the month (`full`) or all time (`soFar`). */
  totals: ProfileTotals;
  grades: GradePyramidRow[];
  topSend: ProfileTopSend | null;
  sessions: RecapSession[];
};

type PlacedTile = { tile: RecapTile; sessionKey: string };

/**
 * One tile per distinct climb sent (the summary's unit of a send), placed in
 * the session of the climb's first send, so the tiles add up to `totals.sends`.
 * Ticks arrive oldest first, so the result is in first-send order.
 */
function placeTiles(ticks: readonly PreparedTick[]): PlacedTile[] {
  const byClimb = new Map<string, { first: PreparedTick; difficulty: number | null; flashed: boolean }>();
  for (const tick of ticks) {
    const { fact } = tick;
    if (!isSendStatus(fact.status)) {
      continue;
    }
    const key = climbKeyOf(fact);
    const difficulty = gradeOf(fact);
    const placed = byClimb.get(key);
    if (!placed) {
      byClimb.set(key, { first: tick, difficulty, flashed: fact.status === 'flash' });
      continue;
    }
    placed.flashed ||= fact.status === 'flash';
    if (difficulty !== null && (placed.difficulty === null || difficulty > placed.difficulty)) {
      placed.difficulty = difficulty;
    }
  }
  return [...byClimb.values()].map(({ first, difficulty, flashed }) => ({
    tile: { difficulty, status: flashed ? 'flash' : 'send', boardType: first.fact.boardType },
    sessionKey: first.sessionKey,
  }));
}

/** Sessions in the order of their first tick, each with its tick count. */
function sessionsOf(ticks: readonly PreparedTick[]): Map<string, { first: PreparedTick; ticks: number }> {
  const sessions = new Map<string, { first: PreparedTick; ticks: number }>();
  for (const tick of ticks) {
    const session = sessions.get(tick.sessionKey);
    if (session) {
      session.ticks += 1;
    } else {
      sessions.set(tick.sessionKey, { first: tick, ticks: 1 });
    }
  }
  return sessions;
}

function buildSessions(
  ticks: readonly PreparedTick[],
  placedTiles: readonly PlacedTile[],
  keepEmptySessions: boolean,
): RecapSession[] {
  const tilesBySession = new Map<string, RecapTile[]>();
  for (const { tile, sessionKey } of placedTiles) {
    const tiles = tilesBySession.get(sessionKey);
    if (tiles) {
      tiles.push(tile);
    } else {
      tilesBySession.set(sessionKey, [tile]);
    }
  }
  const sessions: RecapSession[] = [];
  for (const [key, { first, ticks: tickCount }] of sessionsOf(ticks)) {
    const tiles = tilesBySession.get(key) ?? [];
    if (tiles.length === 0 && !keepEmptySessions) {
      continue;
    }
    sessions.push({
      key,
      date: first.date,
      startedAt: new Date(first.climbedMs).toISOString(),
      ticks: tickCount,
      tiles,
    });
  }
  return sessions;
}

type BuildRecapInput = {
  month: string;
  /** The chosen board's ticks in `month`. */
  monthTicks: readonly PreparedTick[];
  /** The chosen board's ticks of all time. */
  allTimeTicks: readonly PreparedTick[];
};

/** The recap for `month`, or null when the climber has never sent anything on the chosen board. */
export function buildRecap({ month, monthTicks, allTimeTicks }: BuildRecapInput): ProfileRecap | null {
  const monthTotals = buildTotals(monthTicks);
  const kind: RecapKind = monthTotals.sends >= RECAP_MIN_SENDS ? 'full' : 'soFar';
  const sourceTicks = kind === 'full' ? monthTicks : allTimeTicks;
  const totals = kind === 'full' ? monthTotals : buildTotals(allTimeTicks);
  if (totals.sends === 0) {
    return null;
  }
  const placedTiles = placeTiles(sourceTicks);
  const shownTiles = kind === 'full' ? placedTiles : placedTiles.slice(-RECAP_SO_FAR_MAX_TILES);
  return {
    month,
    kind,
    totals,
    grades: buildGradePyramid(sourceTicks),
    topSend: buildTopSends(sourceTicks, 1)[0] ?? null,
    sessions: buildSessions(sourceTicks, shownTiles, kind === 'full'),
  };
}

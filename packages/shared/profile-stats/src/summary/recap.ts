import { climbKeyOf, isSendStatus } from './facts';
import { buildGradePyramid, type GradePyramidRow } from './grade-pyramid';
import { gradeOf } from './grade-scale';
import type { PreparedTick } from './prepared-tick';
import { buildTopSends, type ProfileTopSend } from './top-sends';
import { buildTotals, type ProfileTotals } from './totals';

// The monthly recap: the month's sessions in date order, each with one grade
// tile per send. It is always the month's own ticks, however few: a month with
// fewer than RECAP_MIN_SENDS sends is a short recap, the same numbers told in
// fewer pages (`buildRecapPages`). Nothing from another month ever appears.

export const RECAP_MIN_SENDS = 10;

/**
 * How long the month's story is. `full`: RECAP_MIN_SENDS sends or more.
 * `soFar`: a short month, under RECAP_MIN_SENDS. Both are the month's own
 * ticks. The name is the wire's (`ProfileRecapKind` in GraphQL) and the
 * analytics': app builds that shipped before short months told the month read
 * `soFar` as an all-time story, so the value stays.
 */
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
  /** `full` from RECAP_MIN_SENDS sends in the month, `soFar` under it: a shorter story of the same month. */
  kind: RecapKind;
  /** The month's totals. */
  totals: ProfileTotals;
  grades: GradePyramidRow[];
  topSend: ProfileTopSend | null;
  /** Every session of the month (attempt-only ones included), one tile per distinct climb sent that month. */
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

function buildSessions(ticks: readonly PreparedTick[], placedTiles: readonly PlacedTile[]): RecapSession[] {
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
    sessions.push({
      key,
      date: first.date,
      startedAt: new Date(first.climbedMs).toISOString(),
      ticks: tickCount,
      tiles: tilesBySession.get(key) ?? [],
    });
  }
  return sessions;
}

type BuildRecapInput = {
  month: string;
  /** The chosen board's ticks in `month`. */
  monthTicks: readonly PreparedTick[];
};

/** The recap for `month`, or null when nothing was sent in it on the chosen board. */
export function buildRecap({ month, monthTicks }: BuildRecapInput): ProfileRecap | null {
  const totals = buildTotals(monthTicks);
  if (totals.sends === 0) {
    return null;
  }
  return {
    month,
    kind: totals.sends >= RECAP_MIN_SENDS ? 'full' : 'soFar',
    totals,
    grades: buildGradePyramid(monthTicks),
    topSend: buildTopSends(monthTicks, 1)[0] ?? null,
    sessions: buildSessions(monthTicks, placeTiles(monthTicks)),
  };
}

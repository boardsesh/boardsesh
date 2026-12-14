import { and, asc, desc, eq, exists, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { realBenchmarkCondition, withSerialPlan } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import {
  benchmarkLayoutKeyOf,
  benchmarkWallsByLayout,
  type BenchmarkBoardFit,
  type BenchmarkListEntry,
  type BenchmarkSendFact,
} from '@boardsesh/profile-stats';
import { db } from '../../../../db/client';
import { parseBoardSetIds } from '../../shared/render-board';
import { logbookClimbJoinVisibility, logbookTickRowConditions } from '../logbook-visibility';
import { dayPrecision } from '../profile-summary/tick-facts';

/**
 * Newest sends one request reads. Past it, "every send" means the newest
 * 20,000 flash or send ticks on the board the viewer may see, the cap
 * `profileSummary` puts on a logbook: one import can make a logbook as large as
 * its owner likes, and this is read without signing in. A benchmark first sent
 * before that window and repeated inside it is dated by its oldest repeat in
 * the window.
 */
export const BENCHMARK_SENDS_MAX = 20_000;

const ticks = dbSchema.boardseshTicks;
const aliases = dbSchema.boardClimbAliases;
const climbs = dbSchema.boardClimbs;
const stats = dbSchema.boardClimbStats;
const canonicalClimbUuid = sql<string>`COALESCE(${aliases.canonicalUuid}, ${ticks.climbUuid})`;

function boardCondition(boardType: string | null): SQL {
  // A spray wall never has a list; leaving it out also keeps its wall rules moot.
  return boardType === null ? ne(ticks.boardType, 'spray') : eq(ticks.boardType, boardType);
}

/**
 * The climber's first send of every benchmark they sent, as the viewer may see
 * it, in ONE statement.
 *
 * The inner select reads the newest `BENCHMARK_SENDS_MAX` sends the viewer may
 * see. Row rules and the climb join are the logbook's (`logbook-visibility.ts`):
 * tick privacy, Aurora twins counted once. Dedup aliases resolve to the
 * canonical climb, so a merged climb is one benchmark. Each send asks whether
 * its canonical climb is a real benchmark (never NaN) at the tick's own angle.
 * Postgres answers that from one pass over the partial
 * `board_climb_stats_real_benchmark_idx`, hashed in memory, or from a
 * primary-key probe per send; both are existing indexes.
 *
 * That probe sits in the select list on purpose, and the `LIMIT` keeps the
 * inner select from being flattened. Postgres multiplies the three null-
 * excluding tests of `realBenchmarkCondition` as if independent, so it expects
 * about 1 benchmark row where there are thousands. Given a join, it drove from
 * the benchmark index into every tick at the same angle and ran the privacy
 * checks on that cross product (23.7 s for a 5,500-send logbook on the dev
 * database). A select-list `EXISTS` is never turned into a join, so the sends
 * are read once and each is checked once (0.11 s for the same logbook).
 *
 * The outer select keeps the benchmark sends; `DISTINCT ON` keeps the earliest
 * per climb and angle, so at most one row per benchmark comes back. The listing
 * rules (listed, published, unhidden) are the list's (`catalogue.ts`), so a send
 * of a climb that left the list is dropped when the builder matches it.
 */
export function benchmarkSendsQuery(
  executor: Pick<typeof db, 'select' | 'selectDistinctOn'>,
  userId: string,
  viewerUserId: string | null,
  boardType: string | null,
) {
  const benchmarkAtAngle = executor
    .select({ found: sql`1` })
    .from(stats)
    .where(
      and(
        eq(stats.boardType, ticks.boardType),
        sql`${stats.climbUuid} = ${canonicalClimbUuid}`,
        eq(stats.angle, ticks.angle),
        realBenchmarkCondition(stats.benchmarkDifficulty),
      ),
    );

  const recentSends = executor
    .select({
      isBenchmark: sql<boolean>`${exists(benchmarkAtAngle)}`.as('is_benchmark'),
      uuid: ticks.uuid,
      boardType: ticks.boardType,
      climbUuid: canonicalClimbUuid.as('canonical_climb_uuid'),
      angle: ticks.angle,
      status: ticks.status,
      climbedAt: ticks.climbedAt,
      dayPrecision: dayPrecision.as('day_precision'),
      reportingDate: ticks.reportingDate,
      boardId: ticks.boardId,
    })
    .from(ticks)
    .leftJoin(aliases, and(eq(ticks.climbUuid, aliases.aliasUuid), eq(aliases.boardType, ticks.boardType)))
    .leftJoin(
      climbs,
      and(
        sql`${canonicalClimbUuid} = ${climbs.uuid}`,
        eq(climbs.boardType, ticks.boardType),
        logbookClimbJoinVisibility(viewerUserId),
      ),
    )
    .where(
      and(
        ...logbookTickRowConditions(userId, viewerUserId),
        inArray(ticks.status, ['flash', 'send']),
        boardCondition(boardType),
      ),
    )
    .orderBy(desc(ticks.climbedAt))
    .limit(BENCHMARK_SENDS_MAX)
    .as('recent_sends');

  return executor
    .selectDistinctOn([recentSends.climbUuid, recentSends.boardType, recentSends.angle], {
      uuid: recentSends.uuid,
      boardType: recentSends.boardType,
      climbUuid: recentSends.climbUuid,
      angle: recentSends.angle,
      status: recentSends.status,
      climbedAt: recentSends.climbedAt,
      dayPrecision: recentSends.dayPrecision,
      reportingDate: recentSends.reportingDate,
      boardId: recentSends.boardId,
    })
    .from(recentSends)
    .where(sql`${recentSends.isBenchmark}`)
    .orderBy(
      recentSends.climbUuid,
      recentSends.boardType,
      recentSends.angle,
      asc(recentSends.climbedAt),
      asc(recentSends.uuid),
    );
}

export async function selectBenchmarkSends(
  userId: string,
  viewerUserId: string | null,
  boardType: string | null,
): Promise<BenchmarkSendFact[]> {
  // Serial for the reason `selectProfileTickFacts` is: one logbook, several joins (#4528).
  const rows = await withSerialPlan(db, async (tx) => {
    // The privacy subqueries per send push the estimate past `jit_above_cost`.
    // On PostgreSQL's default JIT settings, compiling them took 300 ms of a
    // 420 ms read on the dev database; interpreted, the same read takes 24 ms.
    // Off for this transaction only, as in `comments.ts`.
    await tx.execute(sql`SET LOCAL jit = off`);
    return benchmarkSendsQuery(tx, userId, viewerUserId, boardType);
  });
  return rows.flatMap((row) =>
    row.status === 'flash' || row.status === 'send'
      ? [
          {
            uuid: row.uuid,
            boardType: row.boardType,
            climbUuid: row.climbUuid,
            angle: row.angle,
            status: row.status,
            climbedAt: row.climbedAt,
            dayPrecision: row.dayPrecision === true,
            reportingDate: row.reportingDate ?? null,
            boardId: row.boardId ?? null,
          },
        ]
      : [],
  );
}

/** A wall the sends were logged on, as the fit and the board art read it. */
export type BenchmarkWall = {
  id: number;
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
};

export async function readWalls(boardIds: readonly number[]): Promise<Map<number, BenchmarkWall>> {
  if (boardIds.length === 0) {
    return new Map();
  }
  const rows = await db
    .select({
      id: dbSchema.userBoards.id,
      boardType: dbSchema.userBoards.boardType,
      layoutId: dbSchema.userBoards.layoutId,
      sizeId: dbSchema.userBoards.sizeId,
      setIds: dbSchema.userBoards.setIds,
    })
    .from(dbSchema.userBoards)
    .where(inArray(dbSchema.userBoards.id, [...new Set(boardIds)]));
  return new Map(
    rows.map((row) => [
      row.id,
      { ...row, layoutId: Number(row.layoutId), sizeId: Number(row.sizeId), setIds: row.setIds ?? '' },
    ]),
  );
}

/**
 * The size and sets each layout is counted for: the wall that logged most of
 * the climber's benchmark sends there (`benchmarkWallsByLayout`). A wall of
 * another board or layout says nothing, and a layout with no wall counts every
 * size and set. The walls the sends name are tick data the logbook already
 * draws boards from, so they are read whoever is looking.
 */
export async function readBenchmarkFits(
  sends: readonly BenchmarkSendFact[],
  lists: ReadonlyMap<string, readonly BenchmarkListEntry[]>,
): Promise<{ fits: Map<string, BenchmarkBoardFit>; walls: Map<number, BenchmarkWall> }> {
  const chosen = benchmarkWallsByLayout(sends, lists);
  const walls = await readWalls([...chosen.values()]);
  const fits = new Map<string, BenchmarkBoardFit>();
  for (const [layoutKey, boardId] of chosen) {
    const wall = walls.get(boardId);
    if (wall && benchmarkLayoutKeyOf(wall.boardType, wall.layoutId) === layoutKey) {
      const setIds = parseBoardSetIds(wall.setIds);
      // A wall with no sets recorded says nothing about them.
      fits.set(layoutKey, { sizeId: wall.sizeId, setIds: setIds.length > 0 ? setIds : null });
    }
  }
  return { fits, walls };
}

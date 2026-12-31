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
import { historyCondition } from '../guest-preview';
import { dayPrecision } from '../profile-summary/tick-facts';

/**
 * Newest sends one request tests. Past it, "every send" means the newest
 * 20,000 flash or send ticks on the board, the cap `profileSummary` puts on a
 * logbook: one import can make a logbook as large as its owner likes, and this
 * is read without signing in. The cap is taken before the privacy rules, so it
 * bounds the work for every viewer. A benchmark first sent before that window
 * and repeated inside it is dated by its oldest repeat in the window.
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
 * it, in ONE statement of two steps.
 *
 * Step one (`recent_sends`) reads the newest `BENCHMARK_SENDS_MAX` flash and
 * send ticks on the board and asks of each whether its canonical climb (dedup
 * aliases resolved, so a merged climb is one benchmark) is a real benchmark
 * (never NaN) at the tick's own angle. It applies no privacy rule and returns
 * nothing to the caller: it only names candidate ticks. That keeps the
 * per-tick cost to the alias probe and one primary-key probe of
 * `board_climb_stats`, and the `LIMIT` bounds the work whatever the logbook's
 * size.
 *
 * That probe sits in the select list on purpose, and the `LIMIT` keeps the
 * select from being flattened. Postgres multiplies the three null-excluding
 * tests of `realBenchmarkCondition` as if independent, so it expects about 1
 * benchmark row where there are thousands. Given a join, it drove from the
 * benchmark index into every tick at the same angle and ran the privacy checks
 * on that cross product (23.7 s for a 5,500-send logbook on the dev database).
 * A select-list `EXISTS` is never turned into a join.
 *
 * Step two is the logbook's own read (`logbook-visibility.ts`: tick privacy,
 * Aurora twins counted once, the climb join), restricted to the candidates.
 * Every rule of `userTicks` and `profileSummary` applies unchanged; the
 * candidate test can only remove rows. The privacy subqueries, about 13 pages
 * a tick for a stranger, now run on the benchmark sends alone instead of on
 * every send.
 *
 * `DISTINCT ON` keeps the earliest send per climb and angle, so at most one
 * row per benchmark comes back. The listing rules (listed, published, unhidden)
 * are the list's (`catalogue.ts`), so a send of a climb that left the list is
 * dropped when the builder matches it.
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
  const sendOnBoard = and(inArray(ticks.status, ['flash', 'send']), boardCondition(boardType));
  const aliasOfTick = and(eq(ticks.climbUuid, aliases.aliasUuid), eq(aliases.boardType, ticks.boardType));

  const recentSends = executor
    .select({
      isBenchmark: sql<boolean>`${exists(benchmarkAtAngle)}`.as('is_benchmark'),
      uuid: ticks.uuid,
    })
    .from(ticks)
    .leftJoin(aliases, aliasOfTick)
    .where(and(eq(ticks.userId, userId), sendOnBoard))
    .orderBy(desc(ticks.climbedAt))
    .limit(BENCHMARK_SENDS_MAX)
    .as('recent_sends');
  const benchmarkSendUuids = executor
    .select({ uuid: recentSends.uuid })
    .from(recentSends)
    .where(sql`${recentSends.isBenchmark}`);

  return executor
    .selectDistinctOn([canonicalClimbUuid, ticks.boardType, ticks.angle], {
      uuid: ticks.uuid,
      boardType: ticks.boardType,
      climbUuid: canonicalClimbUuid.as('canonical_climb_uuid'),
      showIndividual: sql<boolean>`${historyCondition(userId, viewerUserId)}`,
      angle: ticks.angle,
      status: ticks.status,
      climbedAt: ticks.climbedAt,
      dayPrecision: dayPrecision.as('day_precision'),
      reportingDate: ticks.reportingDate,
      boardId: ticks.boardId,
    })
    .from(ticks)
    .leftJoin(aliases, aliasOfTick)
    .leftJoin(
      climbs,
      and(
        sql`${canonicalClimbUuid} = ${climbs.uuid}`,
        eq(climbs.boardType, ticks.boardType),
        logbookClimbJoinVisibility(viewerUserId),
      ),
    )
    .where(and(...logbookTickRowConditions(userId, viewerUserId), sendOnBoard, inArray(ticks.uuid, benchmarkSendUuids)))
    .orderBy(canonicalClimbUuid, ticks.boardType, ticks.angle, asc(ticks.climbedAt), asc(ticks.uuid));
}

export async function selectBenchmarkSends(
  userId: string,
  viewerUserId: string | null,
  boardType: string | null,
): Promise<(BenchmarkSendFact & { showIndividual: boolean })[]> {
  // No list, so nothing to match: a spray wall's sends are never read at all.
  if (boardType === 'spray') {
    return [];
  }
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
            showIndividual: row.showIndividual === true,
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

import { and, eq, gte, inArray, lte, max, sql, type SQL } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import { levelForBoard as deriveBoardLevel, type BoardLevel } from '@boardsesh/board-level';
import { realBenchmarkCondition, rowsOf, type SerialPlanDb } from '@boardsesh/db/queries';
import * as schema from '@boardsesh/db/schema';
import { parsePostgresUtcTimestamp } from '../../../../utils/postgres-timestamps';

const DAY_MS = 24 * 60 * 60 * 1000;
const USUAL_RANGE_DAYS = 90;

type LevelBoard = { boardType: string; layoutId: number };

const canonicalClimbUuid = sql<string>`COALESCE(${schema.boardClimbAliases.canonicalUuid}, ${schema.boardseshTicks.climbUuid})`;

/** SQL equivalent of crowdGrade: only trusted model tiers or a set-angle Moon benchmark. */
function boardLevelGrade(boardType: string): SQL<number | null> {
  const grades = getBoulderGradesForBoard(boardType);
  const minimumDifficulty = Math.min(...grades.map((grade) => grade.difficulty_id));
  const maximumDifficulty = Math.max(...grades.map((grade) => grade.difficulty_id));
  const modelGrade = sql`COALESCE(${schema.boardClimbGrades.universalGrade}, ${schema.boardClimbGrades.localGrade})`;
  // BETWEEN also rejects NaN/infinities in PostgreSQL. Personal tick difficulty
  // never enters either arm; mirrors inherit the canonical climb's crowd grade.
  return sql<number | null>`CASE
    WHEN ${schema.boardClimbGrades.confidence} IN ('confirmed', 'provisional')
      AND ${modelGrade} BETWEEN ${minimumDifficulty} AND ${maximumDifficulty}
      THEN ${modelGrade}
    WHEN ${schema.boardseshTicks.boardType} = 'moonboard'
      AND ${schema.boardseshTicks.angle} = ${schema.boardClimbs.angle}
      AND ${realBenchmarkCondition(schema.boardClimbStats.benchmarkDifficulty)}
      AND ${schema.boardClimbStats.benchmarkDifficulty} < 'Infinity'::double precision
      AND ${schema.boardClimbStats.displayDifficulty} BETWEEN ${minimumDifficulty} AND ${maximumDifficulty}
      THEN ${schema.boardClimbStats.displayDifficulty}
    ELSE NULL
  END`;
}

function boardLevelSendQuery(userId: string, board: LevelBoard, now: Date, recent: boolean) {
  const ticks = schema.boardseshTicks;
  const grade = boardLevelGrade(board.boardType);
  const conditions = [
    eq(ticks.userId, userId),
    eq(ticks.boardType, board.boardType),
    eq(schema.boardClimbs.layoutId, board.layoutId),
    inArray(ticks.status, ['flash', 'send']),
    lte(ticks.climbedAt, now.toISOString()),
  ];
  if (recent) conditions.push(gte(ticks.climbedAt, new Date(now.getTime() - USUAL_RANGE_DAYS * DAY_MS).toISOString()));

  // Canonicalize before resolving the layout and per-angle grade. The board a
  // tick was recorded on can be absent or subsequently reconfigured.
  return new QueryBuilder()
    .select(
      recent
        ? { climbedAt: ticks.climbedAt, grade: grade.as('board_level_grade') }
        : { grade: max(grade).as('best_difficulty') },
    )
    .from(ticks)
    .leftJoin(
      schema.boardClimbAliases,
      and(
        eq(schema.boardClimbAliases.boardType, ticks.boardType),
        eq(schema.boardClimbAliases.aliasUuid, ticks.climbUuid),
      ),
    )
    .innerJoin(
      schema.boardClimbs,
      and(eq(schema.boardClimbs.boardType, ticks.boardType), eq(schema.boardClimbs.uuid, canonicalClimbUuid)),
    )
    .leftJoin(
      schema.boardClimbGrades,
      and(
        eq(schema.boardClimbGrades.boardType, ticks.boardType),
        eq(schema.boardClimbGrades.climbUuid, canonicalClimbUuid),
        eq(schema.boardClimbGrades.angle, ticks.angle),
      ),
    )
    .leftJoin(
      schema.boardClimbStats,
      and(
        eq(schema.boardClimbStats.boardType, ticks.boardType),
        eq(schema.boardClimbStats.climbUuid, canonicalClimbUuid),
        eq(schema.boardClimbStats.angle, ticks.angle),
      ),
    )
    .where(and(...conditions));
}

export function buildBoardLevelRecentSendsQuery(userId: string, board: LevelBoard, now: Date): SQL {
  return boardLevelSendQuery(userId, board, now, true).getSQL();
}

export function buildBoardLevelBestSendQuery(userId: string, board: LevelBoard, now: Date): SQL {
  return boardLevelSendQuery(userId, board, now, false).getSQL();
}

/**
 * The caller must be the logbook owner and supply its guarded executor. Own
 * private and imported sends remain evidence; imported dates use climbed_at.
 * Only recent sends are materialized, plus one all-time best aggregate.
 */
export async function resolveBoardLevel(
  userId: string,
  board: LevelBoard,
  executor: SerialPlanDb,
  now = new Date(),
): Promise<BoardLevel | null> {
  const [recentResult, bestResult] = await Promise.all([
    executor.execute(buildBoardLevelRecentSendsQuery(userId, board, now)),
    executor.execute(buildBoardLevelBestSendQuery(userId, board, now)),
  ]);
  const recentSends = rowsOf<{ climbed_at: string; board_level_grade: number | null }>(recentResult);
  const bestSend = rowsOf<{ best_difficulty: number | null }>(bestResult)[0];
  const normalizedSends = recentSends.flatMap((send) => {
    const climbedAt = parsePostgresUtcTimestamp(send.climbed_at);
    return climbedAt ? [{ ...board, climbedAt, grade: send.board_level_grade }] : [];
  });
  return deriveBoardLevel(normalizedSends, board, { now, bestDifficultyId: bestSend?.best_difficulty ?? null });
}

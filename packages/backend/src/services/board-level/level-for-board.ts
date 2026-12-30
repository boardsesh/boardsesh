import { and, eq, inArray, isNotNull, lte, sql, type SQL } from 'drizzle-orm';
import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import { realBenchmarkCondition, type SerialPlanDb } from '@boardsesh/db/queries';
import {
  boardClimbAliases as aliases,
  boardClimbGrades as grades,
  boardClimbs,
  boardClimbStats as stats,
  boardseshTicks as ticks,
  userBoardLevels as pickedLevels,
} from '@boardsesh/db/schema';
import { levelFromSends, pickedBand, type BoardLevel, type DifficultyBand, type LevelBoard } from './level-rules';

// A log can still have the uuid its climb had before two of them became one.
const loggedClimb = sql<string>`COALESCE(${aliases.canonicalUuid}, ${ticks.climbUuid})`;

/**
 * The crowd grade at the angle climbed, or NULL when nobody should rely on it.
 * `local_grade` and not `universal_grade`: a level is compared with
 * `display_difficulty`, which is on the board's own scale, and the universal grade
 * moves Kilter climbs by more than one id. MoonBoard has crowd grades too. A problem
 * there without one to rely on still counts when it is an official benchmark, with its
 * catalogue grade, at the angle it was set at.
 * BETWEEN also drops NaN and infinity.
 */
function trustedGrade(boardType: string): SQL<number | null> {
  const difficultyIds = getBoulderGradesForBoard(boardType).map((grade) => grade.difficulty_id);
  const lowest = Math.min(...difficultyIds);
  const highest = Math.max(...difficultyIds);
  const crowdGrade = sql<number | null>`CASE
    WHEN ${grades.confidence} IN ('confirmed', 'provisional') AND ${grades.localGrade} BETWEEN ${lowest} AND ${highest}
    THEN ${grades.localGrade} END`;
  if (boardType !== 'moonboard') {
    return crowdGrade;
  }
  const benchmarkGrade = sql`(SELECT ${stats.displayDifficulty} FROM ${stats}
    WHERE ${stats.boardType} = ${ticks.boardType} AND ${stats.climbUuid} = ${boardClimbs.uuid}
      AND ${stats.angle} = ${ticks.angle} AND ${ticks.angle} = ${boardClimbs.angle}
      AND ${realBenchmarkCondition(stats.benchmarkDifficulty)}
      AND ${stats.displayDifficulty} BETWEEN ${lowest} AND ${highest})`;
  return sql<number | null>`COALESCE(${crowdGrade}, ${benchmarkGrade})`;
}

/** The climber's trusted sends on the board, one row per UTC day. Exported for the cost check. */
export function sendDaysQuery(userId: string, { boardType, layoutId }: LevelBoard, executor: SerialPlanDb, now: Date) {
  const trustedSends = executor
    .select({
      day: sql<string>`to_char(${ticks.climbedAt}, 'YYYY-MM-DD')`.as('send_day'),
      difficulty: trustedGrade(boardType).as('trusted_difficulty'),
    })
    .from(ticks)
    .leftJoin(aliases, and(eq(aliases.boardType, ticks.boardType), eq(aliases.aliasUuid, ticks.climbUuid)))
    .innerJoin(boardClimbs, and(eq(boardClimbs.boardType, ticks.boardType), eq(boardClimbs.uuid, loggedClimb)))
    .leftJoin(
      grades,
      and(eq(grades.boardType, ticks.boardType), eq(grades.climbUuid, boardClimbs.uuid), eq(grades.angle, ticks.angle)),
    )
    .where(
      and(
        eq(ticks.userId, userId),
        eq(ticks.boardType, boardType),
        inArray(ticks.status, ['flash', 'send']),
        lte(ticks.climbedAt, now.toISOString()),
        eq(boardClimbs.layoutId, layoutId),
      ),
    )
    .as('trusted_sends');
  return executor
    .select({
      day: trustedSends.day,
      hardestDifficulty: sql<number>`MAX(${trustedSends.difficulty})`.mapWith(Number),
      sendCount: sql<number>`COUNT(*)`.mapWith(Number),
    })
    .from(trustedSends)
    .where(isNotNull(trustedSends.difficulty))
    .groupBy(trustedSends.day);
}

async function readPickedLevel(
  userId: string,
  { boardType, layoutId }: LevelBoard,
  executor: SerialPlanDb,
): Promise<BoardLevel | null> {
  const [picked] = await executor
    .select({ minDifficultyId: pickedLevels.minDifficultyId, maxDifficultyId: pickedLevels.maxDifficultyId })
    .from(pickedLevels)
    .where(
      and(eq(pickedLevels.userId, userId), eq(pickedLevels.boardType, boardType), eq(pickedLevels.layoutId, layoutId)),
    )
    .limit(1);
  const band = picked ? pickedBand(boardType, picked) : null;
  return band && { ...band, source: 'PICKED', bestDifficultyId: null };
}

/**
 * The climber's level on one board (board type + layout), in this order: the level they
 * picked for it, until they clear it; their usual range there; two grades below their
 * best trusted send there to one above; else null. Never a grade from another board,
 * and never the grade they logged themselves.
 *
 * It reads `userId`'s whole logbook, "Only me" logs too, so `userId` has to be the
 * climber who is asking. Run it inside `withSerialPlan`.
 */
export async function levelForBoard(
  userId: string,
  board: LevelBoard,
  executor: SerialPlanDb,
  now: Date = new Date(),
): Promise<BoardLevel | null> {
  const picked = await readPickedLevel(userId, board, executor);
  if (picked) {
    return picked;
  }
  return levelFromSends(await sendDaysQuery(userId, board, executor, now), board.boardType, now);
}

/** Keeps the band a climber picked for a board. Theirs is the only row it can touch. */
export async function savePickedLevel(
  userId: string,
  { boardType, layoutId }: LevelBoard,
  { minDifficultyId, maxDifficultyId }: DifficultyBand,
  executor: SerialPlanDb,
): Promise<void> {
  const picked = { minDifficultyId, maxDifficultyId, updatedAt: new Date() };
  await executor
    .insert(pickedLevels)
    .values({ userId, boardType, layoutId, ...picked })
    .onConflictDoUpdate({
      target: [pickedLevels.userId, pickedLevels.boardType, pickedLevels.layoutId],
      set: picked,
    });
}

/** Forgets the band a climber picked for a board, so their sends decide again. */
export async function clearPickedLevel(
  userId: string,
  { boardType, layoutId }: LevelBoard,
  executor: SerialPlanDb,
): Promise<void> {
  await executor
    .delete(pickedLevels)
    .where(
      and(eq(pickedLevels.userId, userId), eq(pickedLevels.boardType, boardType), eq(pickedLevels.layoutId, layoutId)),
    );
}

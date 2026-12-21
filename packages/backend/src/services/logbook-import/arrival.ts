import { and, asc, count, desc, eq, gte, inArray, isNotNull, notInArray, sql, type SQL } from 'drizzle-orm';
import type { ArrivalClimb, LogbookArrival } from '@boardsesh/shared-schema/generated';
import { resolveRenderBoard } from '@boardsesh/board-config';
import { notAuroraTwinDuplicateWithin } from '@boardsesh/db/queries';
import {
  BOARDSESH_TICK_ORIGINS,
  boardClimbAliases,
  boardClimbs,
  boardClimbStats,
  boardseshTicks,
  userBoards,
  userLogbookImports,
} from '@boardsesh/db/schema';
import { db } from '../../db/client';
import { parsePostgresUtcTimestamp } from '../../utils/postgres-timestamps';
import { fetchOwnerBoards, toTickBoardCandidate } from '../../graphql/resolvers/shared/render-board';
import { isImportableBoardType } from './brands';

/** A climb is the climber's go-to only once they sent it at least this many times. */
export const LOGBOOK_ARRIVAL_GO_TO_MIN_SENDS = 3;

/** The tick's climb after following a deduplicated alias to its canonical uuid. */
const canonicalClimbUuid = sql<string>`COALESCE(${boardClimbAliases.canonicalUuid}, ${boardseshTicks.climbUuid})`;
/** The climber's own grade, else the consensus at the tick's angle, as a difficulty id. */
const effectiveDifficulty = sql<
  number | null
>`COALESCE(${boardseshTicks.difficulty}, ROUND(${boardClimbStats.displayDifficulty})::int)`;
const isSend = inArray(boardseshTicks.status, ['flash', 'send']);

/**
 * The imported ticks of one brand: never native or comp, Aurora's duplicate twins once.
 * Every arrival number reads through this.
 */
function importedTicks(userId: string, boardType: string): SQL {
  const scope = (ticks: typeof boardseshTicks) => and(eq(ticks.userId, userId), eq(ticks.boardType, boardType))!;
  return and(
    scope(boardseshTicks),
    notInArray(boardseshTicks.origin, [...BOARDSESH_TICK_ORIGINS]),
    notAuroraTwinDuplicateWithin(boardseshTicks, scope),
  )!;
}

const aliasJoin = and(
  eq(boardClimbAliases.aliasUuid, boardseshTicks.climbUuid),
  eq(boardClimbAliases.boardType, boardseshTicks.boardType),
);
const statsJoin = and(
  eq(boardClimbStats.climbUuid, canonicalClimbUuid),
  eq(boardClimbStats.boardType, boardseshTicks.boardType),
  eq(boardClimbStats.angle, boardseshTicks.angle),
);

/** One send with its climb, ready to draw. */
async function readArrivalClimb(where: SQL, orderBy: SQL[], userId: string): Promise<ArrivalClimb | null> {
  const [row] = await db
    .select({
      boardType: boardseshTicks.boardType,
      climbUuid: canonicalClimbUuid,
      name: boardClimbs.name,
      angle: boardseshTicks.angle,
      isMirror: boardseshTicks.isMirror,
      difficulty: effectiveDifficulty,
      frames: boardClimbs.frames,
      layoutId: boardClimbs.layoutId,
      compatibleSizeIds: boardClimbs.compatibleSizeIds,
      requiredSetIds: boardClimbs.requiredSetIds,
      boardLayoutId: userBoards.layoutId,
      boardSizeId: userBoards.sizeId,
      boardSetIds: userBoards.setIds,
      climbedAt: boardseshTicks.climbedAt,
    })
    .from(boardseshTicks)
    .leftJoin(boardClimbAliases, aliasJoin)
    .leftJoin(
      boardClimbs,
      and(eq(boardClimbs.uuid, canonicalClimbUuid), eq(boardClimbs.boardType, boardseshTicks.boardType)),
    )
    .leftJoin(boardClimbStats, statsJoin)
    .leftJoin(userBoards, eq(userBoards.id, boardseshTicks.boardId))
    .where(where)
    .orderBy(...orderBy)
    .limit(1);
  if (!row) {
    return null;
  }
  const ownerBoards = (await fetchOwnerBoards([userId])).get(userId) ?? [];
  return {
    climbUuid: row.climbUuid,
    name: row.name ?? 'Unknown Climb',
    angle: row.angle,
    isMirror: row.isMirror ?? false,
    difficulty: row.difficulty == null ? null : Number(row.difficulty),
    frames: row.frames ?? null,
    layoutId: row.layoutId ?? null,
    renderBoard: resolveRenderBoard({
      boardType: row.boardType,
      climbLayoutId: row.layoutId,
      compatibleSizeIds: row.compatibleSizeIds,
      requiredSetIds: row.requiredSetIds,
      tickBoard: toTickBoardCandidate({
        boardType: row.boardType,
        layoutId: row.boardLayoutId,
        sizeId: row.boardSizeId,
        setIds: row.boardSetIds,
      }),
      ownerBoards,
    }),
    climbedAt: parsePostgresUtcTimestamp(row.climbedAt) ?? row.climbedAt,
  };
}

async function readTotals(imported: SQL) {
  const [totals] = await db
    .select({
      tickCount: count(),
      sendCount: sql<number>`(count(*) FILTER (WHERE ${isSend}))::int`,
      flashCount: sql<number>`(count(*) FILTER (WHERE ${boardseshTicks.status} = 'flash'))::int`,
      firstClimbedAt: sql<string | null>`min(${boardseshTicks.climbedAt})::text`,
    })
    .from(boardseshTicks)
    .where(imported);
  return totals;
}

async function readGradeCounts(imported: SQL) {
  const rows = await db
    .select({ difficulty: effectiveDifficulty, count: count() })
    .from(boardseshTicks)
    .leftJoin(boardClimbAliases, aliasJoin)
    .leftJoin(boardClimbStats, statsJoin)
    .where(and(imported, isSend, isNotNull(effectiveDifficulty)))
    .groupBy(effectiveDifficulty)
    .orderBy(asc(effectiveDifficulty));
  return rows.map((row) => ({ difficulty: Number(row.difficulty), count: Number(row.count) }));
}

/** The climb sent most often (at least LOGBOOK_ARRIVAL_GO_TO_MIN_SENDS times); ties go to the latest sent. */
async function readGoTo(imported: SQL) {
  const [row] = await db
    .select({ climbUuid: canonicalClimbUuid, sends: count() })
    .from(boardseshTicks)
    .leftJoin(boardClimbAliases, aliasJoin)
    .where(and(imported, isSend))
    .groupBy(canonicalClimbUuid)
    .having(gte(count(), LOGBOOK_ARRIVAL_GO_TO_MIN_SENDS))
    .orderBy(desc(count()), desc(sql`max(${boardseshTicks.climbedAt})`))
    .limit(1);
  return row ?? null;
}

/** The imported part of one brand's logbook, or null when nothing was imported for it. */
export async function getLogbookArrival(userId: string, boardType: string): Promise<LogbookArrival | null> {
  if (!isImportableBoardType(boardType)) {
    return null;
  }
  const imported = importedTicks(userId, boardType);
  const [totals, gradeCounts, goTo, mark] = await Promise.all([
    readTotals(imported),
    readGradeCounts(imported),
    readGoTo(imported),
    db
      .select({ arrivalSeenAt: userLogbookImports.arrivalSeenAt })
      .from(userLogbookImports)
      .where(and(eq(userLogbookImports.userId, userId), eq(userLogbookImports.boardType, boardType)))
      .limit(1),
  ]);
  const tickCount = Number(totals?.tickCount ?? 0);
  if (tickCount === 0) {
    return null;
  }
  const [hardestSend, goToClimb] = await Promise.all([
    readArrivalClimb(
      and(imported, isSend, isNotNull(effectiveDifficulty))!,
      [desc(effectiveDifficulty), asc(boardseshTicks.climbedAt), asc(boardseshTicks.id)],
      userId,
    ),
    goTo
      ? readArrivalClimb(
          and(imported, isSend, eq(canonicalClimbUuid, goTo.climbUuid))!,
          [desc(boardseshTicks.climbedAt), desc(boardseshTicks.id)],
          userId,
        )
      : Promise.resolve(null),
  ]);
  return {
    boardType,
    tickCount,
    sendCount: Number(totals?.sendCount ?? 0),
    flashCount: Number(totals?.flashCount ?? 0),
    firstClimbedAt: parsePostgresUtcTimestamp(totals?.firstClimbedAt),
    hardestSend,
    goToClimb,
    goToSendCount: goToClimb && goTo ? Number(goTo.sends) : null,
    gradeCounts,
    seenAt: mark[0]?.arrivalSeenAt?.toISOString() ?? null,
  };
}

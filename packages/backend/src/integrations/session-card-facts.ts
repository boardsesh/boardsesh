// The database half of the session card (v2): the board each of the
// exporter's ticks was logged on, whether its climb may appear on a public
// post, and the history that makes a send a new high point or a project.
// The rules live in `session-card-model.ts`; this file only reads.

import { and, eq, inArray, isNotNull, isNull, lt, max, ne, or, sql, sum } from 'drizzle-orm';
import { resolveRenderBoard, supportsStaticBoardRender, type RenderBoardConfig } from '@boardsesh/board-config';
import {
  boardClimbAliases,
  boardClimbs,
  boardSessions,
  boardseshTicks,
  gyms,
  sprayWalls,
  userBoards,
} from '@boardsesh/db/schema';
import { db } from '../db/client';
import { scopedClimbCondition } from '../graphql/resolvers/shared/activity-privacy';
import { fetchOwnerBoards, toTickBoardCandidate } from '../graphql/resolvers/shared/render-board';
import { notableClimbKey, type CardBoardRow, type NotableHistory } from './session-card-model';

export type CardTickFacts = {
  tickUuid: string;
  /** The climb's canonical uuid, through `board_climb_aliases`; the tick's own uuid when it has no alias. */
  canonicalClimbUuid: string;
  boardId: number | null;
  isMirror: boolean;
  featurable: boolean;
  frames: string | null;
  climbLayoutId: number | null;
  compatibleSizeIds: number[] | null;
  requiredSetIds: number[] | null;
  board: (CardBoardRow & { boardType: string; layoutId: number; sizeId: number; setIds: string }) | null;
};

const SEND_STATUSES = ['send', 'flash'] as const;

/** An admin hid the spray wall, or it was deleted: its board then says nothing on a public card. */
const sprayWallHidden = sql<boolean>`coalesce(${isNotNull(sprayWalls.hiddenAt)} or ${isNotNull(sprayWalls.deletedAt)}, false)`;

/** One row per exporter tick, keyed by uuid. Ticks outside `tickUuids` are never read. */
export async function loadCardTickFacts(tickUuids: readonly string[]): Promise<Map<string, CardTickFacts>> {
  if (tickUuids.length === 0) {
    return new Map();
  }
  // The anonymous "listed" rule: a public post is read by strangers, so the
  // exporter's own drafts and unlisted climbs never light the board.
  const featurable = and(
    isNotNull(boardClimbs.uuid),
    eq(boardClimbs.isHidden, false),
    scopedClimbCondition(boardClimbs, null, 'listed'),
  )!;
  const rows = await db
    .select({
      tickUuid: boardseshTicks.uuid,
      canonicalClimbUuid: sql<string>`COALESCE(${boardClimbAliases.canonicalUuid}, ${boardseshTicks.climbUuid})`,
      boardId: boardseshTicks.boardId,
      isMirror: boardseshTicks.isMirror,
      featurable: sql<boolean>`coalesce((${featurable}), false)`,
      frames: boardClimbs.frames,
      climbLayoutId: boardClimbs.layoutId,
      compatibleSizeIds: boardClimbs.compatibleSizeIds,
      requiredSetIds: boardClimbs.requiredSetIds,
      boardType: userBoards.boardType,
      boardLayoutId: userBoards.layoutId,
      boardSizeId: userBoards.sizeId,
      boardSetIds: userBoards.setIds,
      boardName: userBoards.name,
      boardOwnerId: userBoards.ownerId,
      boardIsPublic: userBoards.isPublic,
      boardIsUnlisted: userBoards.isUnlisted,
      boardHideLocation: userBoards.hideLocation,
      boardDeletedAt: userBoards.deletedAt,
      boardSprayWallHidden: sprayWallHidden,
      gymName: gyms.name,
      gymIsPublic: gyms.isPublic,
      gymIsListed: gyms.isListed,
      gymDeletedAt: gyms.deletedAt,
    })
    .from(boardseshTicks)
    .leftJoin(
      boardClimbAliases,
      and(
        eq(boardseshTicks.climbUuid, boardClimbAliases.aliasUuid),
        eq(boardseshTicks.boardType, boardClimbAliases.boardType),
      ),
    )
    .leftJoin(
      boardClimbs,
      and(
        sql`COALESCE(${boardClimbAliases.canonicalUuid}, ${boardseshTicks.climbUuid}) = ${boardClimbs.uuid}`,
        eq(boardClimbs.boardType, boardseshTicks.boardType),
      ),
    )
    .leftJoin(userBoards, eq(boardseshTicks.boardId, userBoards.id))
    .leftJoin(sprayWalls, eq(sprayWalls.boardUuid, userBoards.uuid))
    .leftJoin(gyms, eq(userBoards.gymId, gyms.id))
    .where(inArray(boardseshTicks.uuid, [...tickUuids]));

  return new Map(
    rows.map((row) => {
      const resolveBoard = () => {
        if (
          row.boardType !== null &&
          row.boardName !== null &&
          row.boardOwnerId !== null &&
          row.boardLayoutId !== null &&
          row.boardSizeId !== null
        ) {
          return {
            boardType: row.boardType,
            layoutId: Number(row.boardLayoutId),
            sizeId: Number(row.boardSizeId),
            setIds: row.boardSetIds ?? '',
            name: row.boardName,
            ownerId: row.boardOwnerId,
            isPublic: row.boardIsPublic === true,
            isUnlisted: row.boardIsUnlisted === true,
            hideLocation: row.boardHideLocation === true,
            deletedAt: row.boardDeletedAt,
            sprayWallHidden: row.boardSprayWallHidden === true,
            gym:
              row.gymName !== null
                ? {
                    name: row.gymName,
                    isPublic: row.gymIsPublic === true,
                    isListed: row.gymIsListed === true,
                    deletedAt: row.gymDeletedAt,
                  }
                : null,
          };
        }
        return null;
      };
      return [
        row.tickUuid,
        {
          tickUuid: row.tickUuid,
          canonicalClimbUuid: row.canonicalClimbUuid,
          boardId: row.boardId,
          isMirror: row.isMirror === true,
          featurable: row.featurable === true,
          frames: row.frames,
          climbLayoutId: row.climbLayoutId,
          compatibleSizeIds: row.compatibleSizeIds,
          requiredSetIds: row.requiredSetIds,
          board: resolveBoard(),
        },
      ];
    }),
  );
}

/**
 * The exporter's history before this session started: their hardest earlier
 * send per board type, and which of this session's climbs (at their angle)
 * they had tried, or sent, before, with how many tries. `climbUuids` are
 * canonical; an earlier tick logged under an alias of one counts for it. Ticks
 * of this session never count, even when their clock reads earlier than its
 * start.
 */
export async function loadNotableHistory(params: {
  userId: string;
  sessionId: string;
  startedAt: string;
  boardTypes: readonly string[];
  climbUuids: readonly string[];
}): Promise<NotableHistory> {
  const { userId, sessionId, startedAt, boardTypes, climbUuids } = params;
  const earlier = and(
    eq(boardseshTicks.userId, userId),
    lt(boardseshTicks.climbedAt, startedAt),
    or(isNull(boardseshTicks.sessionId), ne(boardseshTicks.sessionId, sessionId)),
  );
  const aliasRows =
    climbUuids.length === 0
      ? []
      : await db
          .select({ aliasUuid: boardClimbAliases.aliasUuid })
          .from(boardClimbAliases)
          .where(
            and(
              inArray(boardClimbAliases.canonicalUuid, [...climbUuids]),
              inArray(boardClimbAliases.boardType, [...boardTypes]),
            ),
          );
  const loggedUuids = [...new Set([...climbUuids, ...aliasRows.map((row) => row.aliasUuid)])];
  const canonicalUuid = sql<string>`COALESCE(${boardClimbAliases.canonicalUuid}, ${boardseshTicks.climbUuid})`;
  // The same try count as the card's own (`attemptUnits`): a flash is one try.
  const tries = sql<number>`CASE ${boardseshTicks.status}
    WHEN 'flash' THEN 1
    WHEN 'send' THEN GREATEST(${boardseshTicks.attemptCount}, 1)
    WHEN 'attempt' THEN GREATEST(${boardseshTicks.attemptCount}, 0)
    ELSE 0 END`;
  const [bestRows, climbRows] = await Promise.all([
    boardTypes.length === 0
      ? Promise.resolve([])
      : db
          .select({ boardType: boardseshTicks.boardType, best: max(boardseshTicks.difficulty) })
          .from(boardseshTicks)
          .where(
            and(
              earlier,
              inArray(boardseshTicks.boardType, [...boardTypes]),
              inArray(boardseshTicks.status, [...SEND_STATUSES]),
            ),
          )
          .groupBy(boardseshTicks.boardType),
    climbUuids.length === 0
      ? Promise.resolve([])
      : db
          .select({
            boardType: boardseshTicks.boardType,
            climbUuid: canonicalUuid,
            angle: boardseshTicks.angle,
            sent: sql<boolean>`bool_or(${inArray(boardseshTicks.status, [...SEND_STATUSES])})`,
            tries: sum(tries).mapWith(Number),
          })
          .from(boardseshTicks)
          .leftJoin(
            boardClimbAliases,
            and(
              eq(boardseshTicks.climbUuid, boardClimbAliases.aliasUuid),
              eq(boardseshTicks.boardType, boardClimbAliases.boardType),
            ),
          )
          .where(and(earlier, inArray(boardseshTicks.climbUuid, loggedUuids)))
          .groupBy(boardseshTicks.boardType, canonicalUuid, boardseshTicks.angle),
  ]);
  const priorBestDifficultyByBoardType = new Map<string, number>();
  for (const row of bestRows) {
    if (row.best !== null) {
      priorBestDifficultyByBoardType.set(row.boardType, row.best);
    }
  }
  const earlierTriedClimbs = new Set<string>();
  const earlierSentClimbs = new Set<string>();
  const earlierTriesByClimb = new Map<string, number>();
  for (const row of climbRows) {
    const key = notableClimbKey(row);
    earlierTriedClimbs.add(key);
    if (row.sent) {
      earlierSentClimbs.add(key);
    }
    earlierTriesByClimb.set(key, row.tries ?? 0);
  }
  return { priorBestDifficultyByBoardType, earlierTriedClimbs, earlierSentClimbs, earlierTriesByClimb };
}

/** The session's own board row, for a tick that carries no board of its own. */
export async function loadSessionBoardId(sessionId: string): Promise<number | null> {
  const [session] = await db
    .select({ boardId: boardSessions.boardId })
    .from(boardSessions)
    .where(eq(boardSessions.id, sessionId))
    .limit(1);
  return session?.boardId ?? null;
}

/** The session board's facts, read like a tick's. */
export async function loadCardBoardRow(boardId: number): Promise<CardTickFacts['board']> {
  const [row] = await db
    .select({
      boardType: userBoards.boardType,
      layoutId: userBoards.layoutId,
      sizeId: userBoards.sizeId,
      setIds: userBoards.setIds,
      name: userBoards.name,
      ownerId: userBoards.ownerId,
      isPublic: userBoards.isPublic,
      isUnlisted: userBoards.isUnlisted,
      hideLocation: userBoards.hideLocation,
      deletedAt: userBoards.deletedAt,
      sprayWallHidden,
      gymName: gyms.name,
      gymIsPublic: gyms.isPublic,
      gymIsListed: gyms.isListed,
      gymDeletedAt: gyms.deletedAt,
    })
    .from(userBoards)
    .leftJoin(sprayWalls, eq(sprayWalls.boardUuid, userBoards.uuid))
    .leftJoin(gyms, eq(userBoards.gymId, gyms.id))
    .where(eq(userBoards.id, boardId))
    .limit(1);
  if (!row) {
    return null;
  }
  const { gymName, gymIsPublic, gymIsListed, gymDeletedAt, ...board } = row;
  return {
    ...board,
    layoutId: Number(board.layoutId),
    sizeId: Number(board.sizeId),
    setIds: board.setIds ?? '',
    sprayWallHidden: board.sprayWallHidden === true,
    gym:
      gymName !== null
        ? { name: gymName, isPublic: gymIsPublic === true, isListed: gymIsListed === true, deletedAt: gymDeletedAt }
        : null,
  };
}

/**
 * Which board configuration to draw the featured climb on, by the same ladder
 * as the session recap: the tick's own board, then the climber's boards, then
 * the layout's biggest size. Null for a board the static renderer can't draw
 * (spray walls, Quantum) or a climb with no layout.
 */
export async function resolveCardRenderBoard(
  userId: string,
  boardType: string,
  facts: CardTickFacts,
): Promise<RenderBoardConfig | null> {
  if (!supportsStaticBoardRender(boardType) || facts.climbLayoutId === null) {
    return null;
  }
  const ownerBoards = (await fetchOwnerBoards([userId])).get(userId) ?? [];
  return resolveRenderBoard({
    boardType,
    climbLayoutId: facts.climbLayoutId,
    compatibleSizeIds: facts.compatibleSizeIds,
    requiredSetIds: facts.requiredSetIds,
    tickBoard: facts.board
      ? toTickBoardCandidate({
          boardType: facts.board.boardType,
          layoutId: facts.board.layoutId,
          sizeId: facts.board.sizeId,
          setIds: facts.board.setIds,
        })
      : null,
    ownerBoards,
  });
}

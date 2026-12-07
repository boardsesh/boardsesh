// The database half of the session card (v2): the board each of the
// exporter's ticks was logged on, whether its climb may appear on a public
// post, and the history that makes a send a new high point or a project.
// The rules live in `session-card-model.ts`; this file only reads.

import { and, eq, inArray, isNotNull, isNull, lt, max, ne, or, sql } from 'drizzle-orm';
import { resolveRenderBoard, supportsStaticBoardRender, type RenderBoardConfig } from '@boardsesh/board-config';
import { boardClimbAliases, boardClimbs, boardSessions, boardseshTicks, gyms, userBoards } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { scopedClimbCondition } from '../graphql/resolvers/shared/activity-privacy';
import { fetchOwnerBoards, toTickBoardCandidate } from '../graphql/resolvers/shared/render-board';
import { notableClimbKey, type CardBoardRow, type NotableHistory } from './session-card-model';

export type CardTickFacts = {
  tickUuid: string;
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

/** One row per exporter tick, keyed by uuid. Ticks outside `tickUuids` are never read. */
export async function loadCardTickFacts(tickUuids: readonly string[]): Promise<Map<string, CardTickFacts>> {
  if (tickUuids.length === 0) return new Map();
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
    .leftJoin(gyms, eq(userBoards.gymId, gyms.id))
    .where(inArray(boardseshTicks.uuid, [...tickUuids]));

  return new Map(
    rows.map((row) => [
      row.tickUuid,
      {
        tickUuid: row.tickUuid,
        boardId: row.boardId,
        isMirror: row.isMirror === true,
        featurable: row.featurable === true,
        frames: row.frames,
        climbLayoutId: row.climbLayoutId,
        compatibleSizeIds: row.compatibleSizeIds,
        requiredSetIds: row.requiredSetIds,
        board:
          row.boardType !== null &&
          row.boardName !== null &&
          row.boardOwnerId !== null &&
          row.boardLayoutId !== null &&
          row.boardSizeId !== null
            ? {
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
                gym:
                  row.gymName !== null
                    ? {
                        name: row.gymName,
                        isPublic: row.gymIsPublic === true,
                        isListed: row.gymIsListed === true,
                        deletedAt: row.gymDeletedAt,
                      }
                    : null,
              }
            : null,
      },
    ]),
  );
}

/**
 * The exporter's history before this session started: their hardest earlier
 * send per board type, and which of this session's climbs (at their angle)
 * they had tried, or sent, before. Ticks of this session never count, even
 * when their clock reads earlier than its start.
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
            climbUuid: boardseshTicks.climbUuid,
            angle: boardseshTicks.angle,
            sent: sql<boolean>`bool_or(${inArray(boardseshTicks.status, [...SEND_STATUSES])})`,
          })
          .from(boardseshTicks)
          .where(and(earlier, inArray(boardseshTicks.climbUuid, [...climbUuids])))
          .groupBy(boardseshTicks.boardType, boardseshTicks.climbUuid, boardseshTicks.angle),
  ]);
  const priorBestDifficultyByBoardType = new Map<string, number>();
  for (const row of bestRows) {
    if (row.best !== null) priorBestDifficultyByBoardType.set(row.boardType, row.best);
  }
  const earlierTriedClimbs = new Set<string>();
  const earlierSentClimbs = new Set<string>();
  for (const row of climbRows) {
    const key = notableClimbKey(row);
    earlierTriedClimbs.add(key);
    if (row.sent) earlierSentClimbs.add(key);
  }
  return { priorBestDifficultyByBoardType, earlierTriedClimbs, earlierSentClimbs };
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
      gymName: gyms.name,
      gymIsPublic: gyms.isPublic,
      gymIsListed: gyms.isListed,
      gymDeletedAt: gyms.deletedAt,
    })
    .from(userBoards)
    .leftJoin(gyms, eq(userBoards.gymId, gyms.id))
    .where(eq(userBoards.id, boardId))
    .limit(1);
  if (!row) return null;
  const { gymName, gymIsPublic, gymIsListed, gymDeletedAt, ...board } = row;
  return {
    ...board,
    layoutId: Number(board.layoutId),
    sizeId: Number(board.sizeId),
    setIds: board.setIds ?? '',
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
  if (!supportsStaticBoardRender(boardType) || facts.climbLayoutId === null) return null;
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

import { and, desc, eq, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { boardseshTicks as ticks, userBoards, boardClimbs, boardClimbAliases } from '@boardsesh/db/schema';
import { logbookBoardJoin, logbookClimbJoinVisibility, logbookTickRowConditions } from './logbook-visibility';
import { db } from '../../../db/client';
import { BoardNameSchema } from '../../../validation/schemas';
import { decodeClimbLogsCursor, encodeClimbLogsCursor } from '../../../utils/climb-logs-cursor';
import { validateInput } from '../shared/helpers';
import { historyCondition, hasOlderActivity } from './guest-preview';

type PageArgs = { userId: string; boardType?: string | null; first?: number | null; after?: string | null };

export async function userTicksPage(
  _: unknown,
  { userId, boardType, first, after }: PageArgs,
  ctx?: ConnectionContext,
) {
  const viewer = ctx?.isAuthenticated ? (ctx.userId ?? null) : null;
  const size = first ?? 50;
  if (boardType != null) {
    validateInput(BoardNameSchema, boardType, 'boardType');
  }
  const cursor = after != null && after.length <= 256 ? decodeClimbLogsCursor(after) : null;
  if (!Number.isInteger(size) || size < 1 || size > 100 || (after != null && (!cursor || cursor.id <= 0n))) {
    throw new GraphQLError('Invalid logbook page', { extensions: { code: 'BAD_USER_INPUT' } });
  }

  const records = await db
    .select({
      id: ticks.id,
      uuid: ticks.uuid,
      climbUuid: ticks.climbUuid,
      boardType: ticks.boardType,
      climbedAt: ticks.climbedAt,
      status: ticks.status,
      angle: ticks.angle,
      isMirror: ticks.isMirror,
      attemptCount: ticks.attemptCount,
      quality: ticks.quality,
      difficulty: ticks.difficulty,
      comment: ticks.comment,
      boardDisplayName: userBoards.name,
    })
    .from(ticks)
    .leftJoin(
      boardClimbAliases,
      and(eq(ticks.boardType, boardClimbAliases.boardType), eq(ticks.climbUuid, boardClimbAliases.aliasUuid)),
    )
    .leftJoin(
      boardClimbs,
      and(
        eq(ticks.boardType, boardClimbs.boardType),
        eq(boardClimbs.uuid, sql`COALESCE(${boardClimbAliases.canonicalUuid},${ticks.climbUuid})`),
        logbookClimbJoinVisibility(viewer),
      ),
    )
    .leftJoin(userBoards, logbookBoardJoin(viewer))
    .where(
      and(
        historyCondition(userId, viewer),
        ...logbookTickRowConditions(userId, viewer),
        boardType != null ? eq(ticks.boardType, boardType) : undefined,
        cursor
          ? sql`(${ticks.climbedAt},${ticks.id}) < (${cursor.climbedAt}::timestamp,${cursor.id.toString()}::bigint)`
          : undefined,
      ),
    )
    .orderBy(desc(ticks.climbedAt), desc(ticks.id))
    .limit(size + 1);
  const nextCursor = records.length > size ? encodeClimbLogsCursor(records[size - 1]) : null;
  const items = records
    .slice(0, size)
    .map(({ id: _id, ...entry }) => ({ ...entry, isMirror: entry.isMirror ?? false, comment: entry.comment ?? '' }));
  return { items, nextCursor, requiresSignIn: !viewer && !nextCursor && (await hasOlderActivity(userId)) };
}

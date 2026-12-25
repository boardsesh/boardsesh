import { and, eq, exists, isNotNull, isNull, notExists, sql, type SQLWrapper } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { authSubjectCutoffs } from '@boardsesh/db/schema/auth';
import { GraphQLError } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { boardSessionParticipants, boardSessions, esp32Controllers, userBoards } from '@boardsesh/db/schema';
import { resourceAccessCondition } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { logger } from '../../../utils/logger';

function unauthenticated(): never {
  throw new GraphQLError('Controller authentication required', { extensions: { code: 'UNAUTHENTICATED' } });
}

// Drizzle errors include bound parameters. Never forward the API key to a
// client or error reporter, and keep storage outages distinct from revocation.
export function controllerStorageUnavailable(): never {
  throw new GraphQLError('Controller storage temporarily unavailable', { extensions: { code: 'SERVICE_UNAVAILABLE' } });
}

/** Bind every fresh lookup to the id, secret and owner authenticated together at connect. */
function controllerRegistration(ctx: ConnectionContext) {
  const { controllerId, controllerApiKey, controllerOwnerUserId } = ctx;
  if (!controllerId || !controllerApiKey || !controllerOwnerUserId || ctx.userId || ctx.isAuthenticated) {
    unauthenticated();
  }
  return {
    ownerId: controllerOwnerUserId,
    matches: and(
      eq(esp32Controllers.id, controllerId),
      eq(esp32Controllers.apiKey, controllerApiKey),
      eq(esp32Controllers.userId, controllerOwnerUserId),
      // Account deletion can be staged before the registration cascades.
      notExists(
        new QueryBuilder()
          .select({ id: authSubjectCutoffs.userId })
          .from(authSubjectCutoffs)
          .where(and(eq(authSubjectCutoffs.userId, controllerOwnerUserId), isNotNull(authSubjectCutoffs.deletedAt))),
      ),
    ),
  };
}

export async function registeredControllerOwner(ctx: ConnectionContext): Promise<string | undefined> {
  const { matches } = controllerRegistration(ctx);
  const [registration] = await db
    .select({ userId: esp32Controllers.userId })
    .from(esp32Controllers)
    .where(matches)
    .limit(1)
    .catch(controllerStorageUnavailable);
  return registration?.userId ?? undefined;
}

/** Heartbeats and diagnostic uploads have no session authority. */
export async function touchController(ctx: ConnectionContext) {
  const [registration] = await db
    .update(esp32Controllers)
    .set({ lastSeenAt: new Date() })
    .where(controllerRegistration(ctx).matches)
    .returning({ id: esp32Controllers.id })
    .catch(controllerStorageUnavailable);
  return registration ?? unauthenticated();
}

// Settings saves sets in selection order. Compare membership in both
// directions, ignoring duplicates and whitespace around separators.
function matchingHoldSets() {
  const ids = (column: SQLWrapper) =>
    sql`array_remove(regexp_split_to_array(trim(${column}), '[[:space:]]*,[[:space:]]*'), '')`;
  const board = ids(userBoards.setIds);
  const device = ids(esp32Controllers.setIds);
  return sql`${board} @> ${device} AND ${board} <@ ${device}`;
}

// Shared by assignment and use. The current wall is board_sessions.board_id,
// never a path supplied by the device or another board attached to the party.
// Match the durable membership and resource policy of the queue subscription
// in the same primary snapshot as the registration and board ownership.
function eligibleSession(ownerId: string, sessionId: string) {
  return exists(
    db
      .select({ id: boardSessions.id })
      .from(boardSessions)
      .innerJoin(userBoards, eq(userBoards.id, boardSessions.boardId))
      .innerJoin(boardSessionParticipants, eq(boardSessionParticipants.sessionId, boardSessions.id))
      .where(
        and(
          eq(boardSessions.id, sessionId),
          eq(boardSessions.origin, 'explicit'),
          eq(boardSessions.status, 'active'),
          isNull(boardSessions.endedAt),
          eq(boardSessionParticipants.userId, ownerId),
          resourceAccessCondition('session', boardSessions.id, ownerId),
          eq(userBoards.ownerId, ownerId),
          isNull(userBoards.deletedAt),
          eq(userBoards.boardType, esp32Controllers.boardName),
          eq(userBoards.layoutId, esp32Controllers.layoutId),
          eq(userBoards.sizeId, esp32Controllers.sizeId),
          matchingHoldSets(),
        ),
      ),
  );
}

function unauthorizedSession(): never {
  throw new GraphQLError('Controller not authorized for session', { extensions: { code: 'FORBIDDEN' } });
}

/** Only a human owner may assign a device, explicitly or by joining the session. */
export async function assignControllers(ownerId: string, sessionId: string, controllerId?: string) {
  const assigned = await db
    .update(esp32Controllers)
    .set({ authorizedSessionId: sessionId })
    .where(
      and(
        eq(esp32Controllers.userId, ownerId),
        controllerId === undefined ? undefined : eq(esp32Controllers.id, controllerId),
        eligibleSession(ownerId, sessionId),
      ),
    )
    .returning({ id: esp32Controllers.id });
  if (controllerId !== undefined && assigned.length === 0) {
    unauthorizedSession();
  }
}

export async function assignControllersOnJoin(ctx: ConnectionContext, sessionId: string) {
  if (ctx.isAuthenticated && ctx.userId) {
    try {
      await assignControllers(ctx.userId, sessionId);
    } catch (error) {
      logger.error('[Session] Failed to assign controllers:', error);
    }
  }
}

/** Grants, board binding and the assignment can change mid-stream. Never cache this decision. */
export async function requireControllerAuthorizedForSession(ctx: ConnectionContext, sessionId: string) {
  const { ownerId, matches } = controllerRegistration(ctx);
  const [controller] = await db
    .select({
      id: esp32Controllers.id,
      boardName: esp32Controllers.boardName,
      layoutId: esp32Controllers.layoutId,
      sizeId: esp32Controllers.sizeId,
      setIds: esp32Controllers.setIds,
    })
    .from(esp32Controllers)
    .where(and(matches, eq(esp32Controllers.authorizedSessionId, sessionId), eligibleSession(ownerId, sessionId)))
    .limit(1)
    .catch(controllerStorageUnavailable);
  if (!controller) {
    unauthorizedSession();
  }
  return { ...controller, ownerId };
}

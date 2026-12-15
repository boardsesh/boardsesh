import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import * as dbSchema from '@boardsesh/db/schema';
import { reconcileInferredSessions } from '@boardsesh/db/queries/sessions/inferred';
import { db } from '../../db/client';

/**
 * One climber, one board and one climb for real-DB inferred-session tests.
 *
 * Every row is keyed on the climber's id, so files using different ids can run in
 * parallel workers without deleting each other's sessions, votes or comments.
 */

export const HOUR = 60 * 60 * 1000;
export const MINUTE = 60 * 1000;

/** `climbed_at` as Postgres stores it: UTC wall clock, no zone. */
const storedClimbedAt = (epochMs: number) => new Date(epochMs).toISOString().replace('T', ' ').replace('Z', '');

export function inferredSessionClimber(userId: string) {
  const climbUuid = `${userId}-climb`;
  const boardUuid = `${userId}-board`;
  let boardId = 0;

  async function seed(): Promise<void> {
    await db.execute(sql`
      INSERT INTO "users" (id, email, name, created_at, updated_at)
      VALUES (${userId}, ${userId + '@test.com'}, ${userId}, now(), now())
      ON CONFLICT (id) DO NOTHING
    `);
    const boardResult = await db.execute(sql`
      INSERT INTO user_boards (uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name)
      VALUES (${boardUuid}, ${boardUuid}, ${userId}, 'kilter', 1, 10, '1,20', 'Inferred Session Board')
      ON CONFLICT (uuid) DO UPDATE SET slug = excluded.slug
      RETURNING id
    `);
    boardId = Number(Array.from(boardResult as Iterable<{ id: number }>)[0].id);
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, frames_count, is_draft, is_listed, edge_left, edge_right, edge_bottom, edge_top, created_at)
      VALUES (${climbUuid}, 'kilter', 1, 'test-setter', 'Inferred Session Climb', 'p1r1', 1, false, true, 0, 100, 0, 150, '2024-01-01')
      ON CONFLICT (uuid) DO NOTHING
    `);
  }

  /** Insert a tick and return the bigserial id reconciliation anchors on. */
  async function insertTick(climbedAtMs: number, sessionId: string | null = null): Promise<number> {
    const [row] = await db
      .insert(dbSchema.boardseshTicks)
      .values({
        uuid: uuidv4(),
        userId,
        boardType: 'kilter',
        boardId,
        climbUuid,
        angle: 40,
        status: 'send',
        attemptCount: 1,
        climbedAt: storedClimbedAt(climbedAtMs),
        sessionId,
      })
      .returning({ id: dbSchema.boardseshTicks.id });
    return Number(row.id);
  }

  async function insertExplicitSession(): Promise<string> {
    const sessionId = uuidv4();
    await db.insert(dbSchema.boardSessions).values({
      id: sessionId,
      boardPath: '/kilter/1/10/1,20/40',
      createdByUserId: userId,
      status: 'ended',
    });
    return sessionId;
  }

  async function sessions() {
    return db
      .select({
        id: dbSchema.boardSessions.id,
        origin: dbSchema.boardSessions.origin,
        anchorTickId: dbSchema.boardSessions.anchorTickId,
        startedAt: dbSchema.boardSessions.startedAt,
        endedAt: dbSchema.boardSessions.endedAt,
      })
      .from(dbSchema.boardSessions)
      .where(eq(dbSchema.boardSessions.createdByUserId, userId))
      .orderBy(asc(dbSchema.boardSessions.startedAt), asc(dbSchema.boardSessions.id));
  }

  async function ticks() {
    return db
      .select({
        id: dbSchema.boardseshTicks.id,
        uuid: dbSchema.boardseshTicks.uuid,
        sessionId: dbSchema.boardseshTicks.sessionId,
      })
      .from(dbSchema.boardseshTicks)
      .where(eq(dbSchema.boardseshTicks.userId, userId))
      .orderBy(asc(dbSchema.boardseshTicks.climbedAt), asc(dbSchema.boardseshTicks.id));
  }

  /** The session id each tick holds, keyed by tick id. */
  async function assignments(): Promise<Map<number, string | null>> {
    return new Map((await ticks()).map((tick) => [Number(tick.id), tick.sessionId]));
  }

  const reconcileAt = (epochMs: number) =>
    db.transaction((tx) => reconcileInferredSessions(tx, userId, new Date(epochMs)));

  async function cleanup(): Promise<void> {
    const owned = await db
      .select({ id: dbSchema.boardSessions.id })
      .from(dbSchema.boardSessions)
      .where(eq(dbSchema.boardSessions.createdByUserId, userId));
    const sessionIds = owned.map((session) => session.id);
    await db.execute(sql`DELETE FROM boardsesh_ticks WHERE user_id = ${userId}`);
    await db.delete(dbSchema.integrationExports).where(eq(dbSchema.integrationExports.userId, userId));
    // The climber's own session votes and comments, including any left on a session
    // an earlier run already removed.
    for (const table of [dbSchema.votes, dbSchema.comments] as const) {
      await db.delete(table).where(and(eq(table.entityType, 'session'), eq(table.userId, userId)));
    }
    if (sessionIds.length > 0) {
      await db
        .delete(dbSchema.voteCounts)
        .where(and(eq(dbSchema.voteCounts.entityType, 'session'), inArray(dbSchema.voteCounts.entityId, sessionIds)));
      await db.delete(dbSchema.resourceGrants).where(inArray(dbSchema.resourceGrants.resourceId, sessionIds));
      await db.delete(dbSchema.resourcePrivacy).where(inArray(dbSchema.resourcePrivacy.resourceId, sessionIds));
      await db.delete(dbSchema.boardSessions).where(inArray(dbSchema.boardSessions.id, sessionIds));
    }
    await db.delete(dbSchema.userProfiles).where(eq(dbSchema.userProfiles.userId, userId));
  }

  async function removeFixtures(): Promise<void> {
    await cleanup();
    await db.execute(sql`DELETE FROM board_climbs WHERE uuid = ${climbUuid}`);
    await db.execute(sql`DELETE FROM user_boards WHERE uuid = ${boardUuid}`);
    await db.execute(sql`DELETE FROM "users" WHERE id = ${userId}`);
  }

  return {
    seed,
    insertTick,
    insertExplicitSession,
    sessions,
    ticks,
    assignments,
    reconcileAt,
    cleanup,
    removeFixtures,
  };
}

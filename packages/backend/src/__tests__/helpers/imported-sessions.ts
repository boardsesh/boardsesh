import { randomUUID } from 'node:crypto';
import { expect } from 'vite-plus/test';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../db/client';

/**
 * Shared fixtures for the importer tests that check imported ticks land in
 * inferred sessions (`reconcileImportedTicks`). Each importer writes the same
 * three climbs: two an hour apart one evening, and one back-dated two weeks.
 */

export const HOUR = 60 * 60 * 1000;
export const EVENING = Date.UTC(2026, 2, 4, 18);
export const BACKDATED = Date.UTC(2026, 1, 18, 18);

/** `climbed_at` as Postgres stores it: UTC wall clock, no zone. */
export const storedClimbedAt = (epochMs: number) => new Date(epochMs).toISOString().replace('T', ' ').replace('Z', '');

export type TickGrouping = { climbedAt: string; sessionId: string | null; origin: string | null };

export async function seedClimber(userId: string): Promise<void> {
  await db.execute(sql`
    INSERT INTO users (id, email, name, created_at, updated_at)
    VALUES (${userId}, ${userId + '@test.com'}, ${userId}, now(), now())
    ON CONFLICT (id) DO NOTHING`);
}

/** Drop the climber's ticks and every session they own, with the sessions' privacy rows. */
export async function removeClimber(userId: string): Promise<void> {
  const sessions = await db
    .select({ id: dbSchema.boardSessions.id })
    .from(dbSchema.boardSessions)
    .where(eq(dbSchema.boardSessions.createdByUserId, userId));
  await db.execute(sql`DELETE FROM boardsesh_ticks WHERE user_id = ${userId}`);
  if (sessions.length > 0) {
    const sessionIds = sessions.map((session) => session.id);
    await db.delete(dbSchema.resourceGrants).where(inArray(dbSchema.resourceGrants.resourceId, sessionIds));
    await db.delete(dbSchema.resourcePrivacy).where(inArray(dbSchema.resourcePrivacy.resourceId, sessionIds));
    await db.delete(dbSchema.boardSessions).where(inArray(dbSchema.boardSessions.id, sessionIds));
  }
  await db.execute(sql`DELETE FROM users WHERE id = ${userId}`);
}

/** Every tick of the climber, oldest first, with the session it sits in. */
export async function tickGrouping(userId: string): Promise<TickGrouping[]> {
  return db
    .select({
      climbedAt: dbSchema.boardseshTicks.climbedAt,
      sessionId: dbSchema.boardseshTicks.sessionId,
      origin: dbSchema.boardSessions.origin,
    })
    .from(dbSchema.boardseshTicks)
    .leftJoin(dbSchema.boardSessions, eq(dbSchema.boardSessions.id, dbSchema.boardseshTicks.sessionId))
    .where(eq(dbSchema.boardseshTicks.userId, userId))
    .orderBy(asc(dbSchema.boardseshTicks.climbedAt), asc(dbSchema.boardseshTicks.id));
}

/** The climber's sessions as rows, to prove a second import rewrote nothing. */
export async function sessionRows(userId: string) {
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
    .orderBy(asc(dbSchema.boardSessions.startedAt));
}

/** Snapshot of everything an import could change about grouping. */
export async function groupingSnapshot(userId: string) {
  return { ticks: await tickGrouping(userId), sessions: await sessionRows(userId) };
}

/**
 * The evening's two climbs share one inferred session; the back-dated climb, two
 * weeks earlier, gets its own (the eight-hour gap rule).
 */
export function expectEveningAndBackdatedSessions(grouping: TickGrouping[]): void {
  expect(grouping).toHaveLength(3);
  const [backdated, first, second] = grouping;
  expect(grouping.every((tick) => tick.origin === 'inferred')).toBe(true);
  expect(first.sessionId).toBe(second.sessionId);
  expect(backdated.sessionId).not.toBe(first.sessionId);
}

export function expectNoSessions(grouping: TickGrouping[]): void {
  expect(grouping.length).toBeGreaterThan(0);
  expect(grouping.every((tick) => tick.sessionId === null)).toBe(true);
}

/**
 * A session the climber started with Start, holding one climb logged in the app
 * at `climbedAtMs`. Returns its id.
 */
export async function insertExplicitSession(
  userId: string,
  boardType: string,
  climbUuid: string,
  climbedAtMs: number,
): Promise<string> {
  const sessionId = randomUUID();
  await db.insert(dbSchema.boardSessions).values({
    id: sessionId,
    boardPath: `/${boardType}/1/10/1/40`,
    createdByUserId: userId,
    status: 'ended',
  });
  await db.insert(dbSchema.boardseshTicks).values({
    uuid: randomUUID(),
    userId,
    boardType,
    climbUuid,
    angle: 40,
    status: 'send',
    attemptCount: 1,
    climbedAt: storedClimbedAt(climbedAtMs),
    sessionId,
  });
  return sessionId;
}

/** Every tick sits in the explicit session and no inferred session was minted. */
export async function expectAllInExplicitSession(userId: string, explicitSessionId: string): Promise<void> {
  const grouping = await tickGrouping(userId);
  expect(grouping.length).toBeGreaterThan(1);
  expect(grouping.every((tick) => tick.sessionId === explicitSessionId)).toBe(true);
  const sessions = await sessionRows(userId);
  expect(sessions.map((session) => session.origin)).toEqual(['explicit']);
}

/**
 * Run `work` while Postgres refuses every new session of this climber, so the
 * reconcile fails on a real aborted statement inside the import's transaction.
 * The trigger names the climber: other test files keep minting sessions.
 */
export async function whileNewSessionsAreRefused<T>(userId: string, work: () => Promise<T>): Promise<T> {
  const name = `refuse_sessions_${userId.replaceAll('-', '_')}`;
  await db.execute(
    sql.raw(`
      CREATE OR REPLACE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION '${name}'; END $$`),
  );
  await db.execute(sql.raw(`DROP TRIGGER IF EXISTS ${name} ON board_sessions`));
  await db.execute(
    sql.raw(`
      CREATE TRIGGER ${name} BEFORE INSERT ON board_sessions
      FOR EACH ROW WHEN (NEW.created_by_user_id = '${userId}') EXECUTE FUNCTION ${name}()`),
  );
  try {
    return await work();
  } finally {
    await db.execute(sql.raw(`DROP TRIGGER IF EXISTS ${name} ON board_sessions`));
    await db.execute(sql.raw(`DROP FUNCTION IF EXISTS ${name}()`));
  }
}

/** The import landed whole and ungrouped, and the failure was logged, not thrown. */
export async function expectImportKeptWithoutSessions(userId: string, tickCount: number): Promise<void> {
  const grouping = await tickGrouping(userId);
  expect(grouping).toHaveLength(tickCount);
  expectNoSessions(grouping);
  expect(await sessionRows(userId)).toEqual([]);
}

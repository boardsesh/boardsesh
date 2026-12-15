import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb, type DbInstance } from '@boardsesh/db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { reconcileImportedTicks, type ReconciliationTransaction } from '@boardsesh/db/queries/sessions/inferred';
import { ensureBackgroundJobSchema } from '../../workers/families/__tests__/provider-sync-fixtures';

/**
 * The proof that PROVIDER_SYNC_GRANTS covers grouping imported ticks into
 * sessions. A missing grant would not fail the import: reconcileImportedTicks
 * logs and keeps the ticks. So every write path runs here as an interactive-import
 * login holding only what the migrator granted, and the test fails on any warning.
 *
 * Paths: minting two sessions, a bridging tick merging them (votes and a comment
 * move, the comment's privacy row is written, vote_counts follows through the
 * trigger), and an explicit session taking every tick of an inferred one (the
 * emptied session and its vote are dropped).
 */

const USER_ID = 'isess-grant-climber';
const VOTER_ID = 'isess-grant-voter';
const CLIMB_UUID = 'isess-grant-climb';
const HOUR = 60 * 60 * 1000;
const MORNING = Date.UTC(2026, 4, 10, 9);
const LATER_DAY = Date.UTC(2026, 4, 14, 9);

// The test schema is built from the drizzle schema, so it lacks the vote_counts trigger
// production runs as the caller. Install it from its migration for this test.
const voteCountsFunction = readFileSync(
  new URL('../../../../db/drizzle/0130_vote_count_skip_guard.sql', import.meta.url),
  'utf8',
);

const iso = (epochMs: number) => new Date(epochMs).toISOString().replace('T', ' ').replace('Z', '');

async function seed(database: DbInstance) {
  for (const id of [USER_ID, VOTER_ID]) {
    await database.execute(sql`
      INSERT INTO users (id, email, name, created_at, updated_at)
      VALUES (${id}, ${id + '@test.com'}, ${id}, now(), now()) ON CONFLICT (id) DO NOTHING`);
  }
  // A private profile: new sessions default to followers, so a merge must restrict the moved comment.
  await database
    .insert(dbSchema.userProfiles)
    .values({ userId: USER_ID, isPrivate: true })
    .onConflictDoUpdate({ target: dbSchema.userProfiles.userId, set: { isPrivate: true } });
  await database.execute(sql`
    INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, frames_count, is_draft, is_listed, edge_left, edge_right, edge_bottom, edge_top, created_at)
    VALUES (${CLIMB_UUID}, 'kilter', 1, 'test-setter', 'Grant Climb', 'p1r1', 1, false, true, 0, 100, 0, 150, '2024-01-01')
    ON CONFLICT (uuid) DO NOTHING`);
}

async function cleanup(database: DbInstance) {
  const sessions = await database
    .select({ id: dbSchema.boardSessions.id })
    .from(dbSchema.boardSessions)
    .where(eq(dbSchema.boardSessions.createdByUserId, USER_ID));
  const sessionIds = sessions.map((session) => session.id);
  await database.execute(sql`DELETE FROM boardsesh_ticks WHERE user_id = ${USER_ID}`);
  if (sessionIds.length > 0) {
    await database.delete(dbSchema.votes).where(inArray(dbSchema.votes.entityId, sessionIds));
    await database.delete(dbSchema.comments).where(inArray(dbSchema.comments.entityId, sessionIds));
    await database.delete(dbSchema.resourcePrivacy).where(inArray(dbSchema.resourcePrivacy.resourceId, sessionIds));
    await database.delete(dbSchema.boardSessions).where(inArray(dbSchema.boardSessions.id, sessionIds));
  }
  await database.execute(sql`DELETE FROM content_privacy WHERE owner_id = ${VOTER_ID}`);
  await database.delete(dbSchema.userProfiles).where(eq(dbSchema.userProfiles.userId, USER_ID));
  await database.execute(sql`DELETE FROM board_climbs WHERE uuid = ${CLIMB_UUID}`);
  await database.execute(sql`DELETE FROM users WHERE id IN (${USER_ID}, ${VOTER_ID})`);
}

async function insertTick(database: DbInstance, climbedAtMs: number, sessionId: string | null = null) {
  await database.insert(dbSchema.boardseshTicks).values({
    uuid: randomUUID(),
    userId: USER_ID,
    boardType: 'kilter',
    climbUuid: CLIMB_UUID,
    angle: 40,
    status: 'send',
    attemptCount: 1,
    origin: 'kilter_pull',
    climbedAt: iso(climbedAtMs),
    sessionId,
  });
}

async function inferredSessions(database: DbInstance) {
  return database
    .select({ id: dbSchema.boardSessions.id })
    .from(dbSchema.boardSessions)
    .where(and(eq(dbSchema.boardSessions.createdByUserId, USER_ID), eq(dbSchema.boardSessions.origin, 'inferred')))
    .orderBy(asc(dbSchema.boardSessions.startedAt));
}

describe('inferred-session grants of the provider sync roles', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('lets an interactive-import login mint, merge and drop inferred sessions', async () => {
    vi.stubEnv('INFERRED_SESSIONS_ENABLED', 'true');
    const role = `isess_worker_${randomUUID().replaceAll('-', '')}`;
    const owner = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
    const database = createDb();
    const workerUrl = new URL(process.env.DATABASE_URL!);
    workerUrl.searchParams.set('options', `-c role=${role}`);
    const restrictedClient = postgres(workerUrl.toString(), { max: 1, onnotice: () => {} });
    const restricted = drizzle(restrictedClient) as unknown as ReconciliationTransaction;
    const logger = { warn: vi.fn() };
    const reconcileAsWorker = (climbedAtMs: number[]) =>
      reconcileImportedTicks(restricted, USER_ID, climbedAtMs.map(iso), { logger });
    try {
      await owner.unsafe(`CREATE ROLE "${role}" NOLOGIN`);
      await ensureBackgroundJobSchema(owner, [`interactive-import=${role}`]);
      await owner.unsafe(voteCountsFunction);
      await owner.unsafe(`DROP TRIGGER IF EXISTS votes_count_trigger ON votes;
        CREATE TRIGGER votes_count_trigger AFTER INSERT OR UPDATE OR DELETE ON votes
        FOR EACH ROW EXECUTE FUNCTION update_vote_counts()`);
      await cleanup(database);
      await seed(database);

      // Two runs ten hours apart on one day: two sessions.
      await insertTick(database, MORNING);
      await insertTick(database, MORNING + 10 * HOUR);
      expect(await reconcileAsWorker([MORNING, MORNING + 10 * HOUR])).toEqual({ windows: 1, failedWindows: 0 });
      const [morning, evening] = await inferredSessions(database);
      expect(evening).toBeDefined();

      // Someone high-fives and comments on the evening session, then a back-dated
      // tick bridges the two runs.
      await database
        .insert(dbSchema.votes)
        .values({ userId: VOTER_ID, entityType: 'session', entityId: evening.id, value: 1 });
      const commentUuid = randomUUID();
      await database.insert(dbSchema.comments).values({
        uuid: commentUuid,
        userId: VOTER_ID,
        entityType: 'session',
        entityId: evening.id,
        body: 'Strong finish',
      });
      await insertTick(database, MORNING + 5 * HOUR);
      expect(await reconcileAsWorker([MORNING + 5 * HOUR])).toEqual({ windows: 1, failedWindows: 0 });

      expect(await inferredSessions(database)).toEqual([{ id: morning.id }]);
      const [vote] = await database.select().from(dbSchema.votes).where(eq(dbSchema.votes.userId, VOTER_ID));
      expect(vote.entityId).toBe(morning.id);
      const [comment] = await database.select().from(dbSchema.comments).where(eq(dbSchema.comments.uuid, commentUuid));
      expect(comment.entityId).toBe(morning.id);
      const [commentPrivacy] = await database
        .select({ audience: dbSchema.contentPrivacy.audience })
        .from(dbSchema.contentPrivacy)
        .where(eq(dbSchema.contentPrivacy.entityId, commentUuid));
      expect(commentPrivacy).toEqual({ audience: 'only_me' });
      const counts = await database
        .select({ entityId: dbSchema.voteCounts.entityId, upvotes: dbSchema.voteCounts.upvotes })
        .from(dbSchema.voteCounts)
        .where(inArray(dbSchema.voteCounts.entityId, [morning.id, evening.id]));
      expect(counts).toEqual([{ entityId: morning.id, upvotes: 1 }]);

      // An inferred session with a vote, then the climber's explicit session an hour
      // later takes its only tick: the emptied session and its vote go.
      await insertTick(database, LATER_DAY);
      await reconcileAsWorker([LATER_DAY]);
      const [, emptied] = await inferredSessions(database);
      await database
        .insert(dbSchema.votes)
        .values({ userId: VOTER_ID, entityType: 'session', entityId: emptied.id, value: 1 });
      const explicitId = randomUUID();
      await database.insert(dbSchema.boardSessions).values({
        id: explicitId,
        boardPath: '/kilter/1/10/1,20/40',
        createdByUserId: USER_ID,
        status: 'ended',
      });
      await insertTick(database, LATER_DAY + HOUR, explicitId);
      expect(await reconcileAsWorker([LATER_DAY + HOUR])).toEqual({ windows: 1, failedWindows: 0 });

      expect(await inferredSessions(database)).toEqual([{ id: morning.id }]);
      const laterTicks = await database
        .select({ sessionId: dbSchema.boardseshTicks.sessionId })
        .from(dbSchema.boardseshTicks)
        .where(and(eq(dbSchema.boardseshTicks.userId, USER_ID), sql`climbed_at >= ${iso(LATER_DAY)}`));
      expect(laterTicks).toEqual([{ sessionId: explicitId }, { sessionId: explicitId }]);
      expect(await database.select().from(dbSchema.votes).where(eq(dbSchema.votes.entityId, emptied.id))).toEqual([]);
      const emptiedCounts = await database
        .select()
        .from(dbSchema.voteCounts)
        .where(eq(dbSchema.voteCounts.entityId, emptied.id));
      expect(emptiedCounts).toEqual([]);
      expect(logger.warn).not.toHaveBeenCalled();
    } finally {
      await restrictedClient.end();
      await cleanup(database);
      await owner.unsafe('DROP TRIGGER IF EXISTS votes_count_trigger ON votes');
      await owner.unsafe(`DROP OWNED BY "${role}"`);
      await owner.unsafe(`DROP ROLE "${role}"`);
      await owner.end();
    }
  }, 60_000);
});

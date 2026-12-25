import { createRequire } from 'node:module';
import { sql } from 'drizzle-orm';
import type * as GraphQLModule from 'graphql';
import type { ClimbLogsInput, ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

/**
 * What `climbLogs` adds for a social list, against the real worker Postgres:
 * likes, the caller's own like, the reply count, how many climbers logged the
 * climb, and the `likeMe` ranking. Paging, filters and spray-wall visibility
 * live in climb-logs.test.ts.
 */

vi.mock('../utils/rate-limiter', () => ({ checkRateLimit: vi.fn(), resetAllRateLimits: vi.fn() }));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));
// No list outlives its test. The key is kept, so a test can check its scope.
const cacheKeys = vi.hoisted(() => [] as string[]);
const cachedLists = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../utils/redis-read-through', () => ({
  readThroughRedis: async ({ key, load }: { key: string; load: () => Promise<unknown> }) => {
    cacheKeys.push(key);
    if (!cachedLists.has(key)) {
      cachedLists.set(key, await load());
    }
    return cachedLists.get(key);
  },
}));

// The CJS copy the schema was built with, as in climb-logs.test.ts.
const { execute, parse } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;
const { db } = await import('../db/client');
const { schema } = await import('../graphql/index');
const { climbLogSocialCounts } = await import('../graphql/resolvers/social/climb-log-social');

const VIEWER = 'cls-viewer';
const TWIN = 'cls-twin';
const SOME = 'cls-some';
const NONE = 'cls-none';
const PRIVATE = 'cls-private';
const ALL_USERS = [VIEWER, TWIN, SOME, NONE, PRIVATE];
const BOARD = 'kilter';
const CLIMB = 'cls-climb';
const OTHER_CLIMBS = ['cls-a', 'cls-b', 'cls-c'];

const QUERY = `
  query ($input: ClimbLogsInput!) {
    climbLogs(input: $input) {
      items { uuid userId upvotes userVote commentCount sharedSends }
      cursor
      hasMore
      climberCount
    }
  }
`;

type Item = {
  uuid: string;
  userId: string;
  upvotes: number;
  userVote: number;
  commentCount: number;
  sharedSends: number | null;
};
type Answer = { items: Item[]; cursor: string | null; hasMore: boolean; climberCount: number | null };

async function ask(viewer: string | null, input: Partial<ClimbLogsInput> = {}): Promise<Answer> {
  const result = await execute({
    schema,
    document: parse(QUERY),
    variableValues: { input: { boardType: BOARD, climbUuid: CLIMB, ...input } },
    contextValue: {
      connectionId: `conn-${viewer ?? 'anon'}`,
      isAuthenticated: viewer != null,
      userId: viewer,
    } as unknown as ConnectionContext,
  });
  expect((result.errors ?? []).map((error) => error.message)).toEqual([]);
  return (result.data as unknown as { climbLogs: Answer }).climbLogs;
}

let tickSeq = 0;
async function logClimb(
  userId: string,
  overrides: Partial<typeof dbSchema.boardseshTicks.$inferInsert> = {},
): Promise<string> {
  tickSeq += 1;
  const uuid = `cls-tick-${tickSeq}`;
  await db.insert(dbSchema.boardseshTicks).values({
    uuid,
    userId,
    boardType: BOARD,
    climbUuid: CLIMB,
    angle: 40,
    status: 'send',
    attemptCount: 1,
    comment: '',
    // Later calls are newer logs.
    climbedAt: new Date(Date.UTC(2026, 4, 1, 0, tickSeq)).toISOString(),
    ...overrides,
  });
  return uuid;
}

async function sendAll(userId: string, climbUuids: readonly string[]) {
  for (const climbUuid of climbUuids) {
    await logClimb(userId, { climbUuid });
  }
}

/** A log a private climber chose to show everybody. */
const republish = (tickUuid: string, ownerId: string) =>
  db.insert(dbSchema.contentPrivacy).values({
    entityType: 'tick',
    entityId: tickUuid,
    ownerId,
    audience: 'public',
    publicConsentRevision: 1,
  });
const goPrivate = (userId: string) =>
  db.insert(dbSchema.userProfiles).values({ userId, isPrivate: true, privacyRevision: 1 });

const keepPrivate = (tickUuid: string, ownerId: string) =>
  db.insert(dbSchema.contentPrivacy).values({ entityType: 'tick', entityId: tickUuid, ownerId, audience: 'only_me' });

beforeAll(async () => {
  for (const userId of ALL_USERS) {
    await db.execute(sql`
      INSERT INTO users (id, email, name, created_at, updated_at)
      VALUES (${userId}, ${`${userId}@test.com`}, ${userId}, now(), now())
      ON CONFLICT (id) DO NOTHING
    `);
  }
});

beforeEach(async () => {
  cacheKeys.length = 0;
  cachedLists.clear();
  await db.execute(sql`DELETE FROM votes WHERE entity_id LIKE 'cls-%'`);
  await db.execute(sql`DELETE FROM vote_counts WHERE entity_id LIKE 'cls-%'`);
  await db.execute(sql`DELETE FROM comments WHERE entity_id LIKE 'cls-%'`);
  await db.execute(sql`DELETE FROM content_privacy WHERE owner_id LIKE 'cls-%'`);
  await db.execute(sql`DELETE FROM boardsesh_ticks WHERE uuid LIKE 'cls-%'`);
  await db.execute(sql`DELETE FROM user_follows WHERE follower_id LIKE 'cls-%'`);
  await db.execute(sql`DELETE FROM user_profiles WHERE user_id LIKE 'cls-%'`);
  await db.execute(sql`DELETE FROM board_climbs WHERE uuid LIKE 'cls-%'`);
  await db.execute(sql`DELETE FROM spray_walls WHERE board_uuid LIKE 'cls-%'`);
  await db.execute(sql`DELETE FROM user_boards WHERE uuid LIKE 'cls-%'`);
  for (const uuid of [CLIMB, ...OTHER_CLIMBS]) {
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, frames_count, is_draft, is_listed, created_at)
      VALUES (${uuid}, ${BOARD}, 1, ${uuid}, 'p1r1', 1, false, true, '2024-01-01')
    `);
  }
});

describe('likes and replies on a log', () => {
  const like = (userId: string, entityId: string) =>
    db.insert(dbSchema.votes).values({ userId, entityType: 'tick', entityId, value: 1 });
  const reply = (userId: string, entityId: string, uuid: string, deletedAt: Date | null = null) =>
    db.insert(dbSchema.comments).values({ uuid, userId, entityType: 'tick', entityId, body: 'Same here', deletedAt });

  it("counts each log's own likes and says which one the caller liked", async () => {
    const liked = await logClimb(TWIN);
    const plain = await logClimb(SOME);
    await like(VIEWER, liked);
    await like(NONE, liked);
    // The test schema has no vote_counts trigger: write the tally it would keep.
    await db
      .insert(dbSchema.voteCounts)
      .values({ entityType: 'tick', entityId: liked, upvotes: 2, score: 2, createdAt: new Date() });

    const byUuid = new Map((await ask(VIEWER)).items.map((item) => [item.uuid, item]));
    expect(byUuid.get(liked)).toMatchObject({ upvotes: 2, userVote: 1 });
    expect(byUuid.get(plain)).toMatchObject({ upvotes: 0, userVote: 0 });
    // Signed out: the count is public, the like belongs to nobody.
    expect((await ask(null)).items.find((item) => item.uuid === liked)).toMatchObject({ upvotes: 2, userVote: 0 });
  });

  it('counts replies the caller may read, and never a deleted one', async () => {
    const log = await logClimb(TWIN);
    await reply(SOME, log, 'cls-reply-1');
    await reply(SOME, log, 'cls-reply-2', new Date());
    await reply(NONE, log, 'cls-reply-3');
    await db
      .insert(dbSchema.contentPrivacy)
      .values({ entityType: 'comment', entityId: 'cls-reply-3', ownerId: NONE, audience: 'only_me' });

    expect((await ask(VIEWER)).items[0].commentCount).toBe(1);
    // The log's owner reads every reply on it.
    expect((await ask(TWIN)).items[0].commentCount).toBe(2);
  });
});

describe('an app from before likes and replies', () => {
  it('pays for no extra statement', async () => {
    const log = await logClimb(TWIN);
    const select = vi.spyOn(db, 'select');
    const transaction = vi.spyOn(db, 'transaction');
    try {
      await climbLogSocialCounts([log], VIEWER, new Set(['uuid', 'comment']));
      expect(select).not.toHaveBeenCalled();
      await execute({
        schema,
        document: parse('query ($input: ClimbLogsInput!) { climbLogs(input: $input) { items { uuid } hasMore } }'),
        variableValues: { input: { boardType: BOARD, climbUuid: CLIMB } },
        contextValue: { connectionId: 'conn-old', isAuthenticated: false } as unknown as ConnectionContext,
      });
      // The climber count is the only read here that opens a transaction.
      expect(transaction).not.toHaveBeenCalled();
    } finally {
      select.mockRestore();
      transaction.mockRestore();
    }
  });
});

describe('climberCount', () => {
  it('is null when the count fails, and the logs still load', async () => {
    const log = await logClimb(TWIN);
    const transaction = vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('statement timeout'));
    try {
      const answer = await ask(VIEWER);
      expect(answer.climberCount).toBeNull();
      expect(answer.items.map((item) => item.uuid)).toEqual([log]);
    } finally {
      transaction.mockRestore();
    }
  });

  it('does not tell a stranger that anybody logs on a private wall', async () => {
    const wall = { boardType: 'spray', climbUuid: 'cls-spray-climb' };
    await db.execute(sql`
      INSERT INTO user_boards (uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name, is_public, has_leds)
      VALUES ('cls-wall', 'cls-wall', ${TWIN}, 'spray', 990771, 990771, '1', 'Cls wall', false, false)
    `);
    await db.execute(sql`INSERT INTO spray_walls (board_uuid, layout_id) VALUES ('cls-wall', 990771)`);
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, frames_count, is_draft, is_listed, created_at)
      VALUES (${wall.climbUuid}, 'spray', 990771, 'Cls', 'p1r1', 1, false, true, '2026-01-01')
    `);
    await logClimb(TWIN, wall);

    expect(await ask(SOME, wall)).toMatchObject({ items: [], climberCount: 0 });
    expect((await ask(TWIN, wall)).climberCount).toBe(1);
  });

  it('counts climbers, not logs, and follows the filters', async () => {
    await logClimb(TWIN);
    await logClimb(TWIN);
    await logClimb(SOME, { comment: 'reachy' });

    expect((await ask(VIEWER, { latestPerClimber: true, limit: 1 })).climberCount).toBe(2);
    expect((await ask(VIEWER, { withNotes: true })).climberCount).toBe(1);
  });

  it('leaves out a log the caller may not read', async () => {
    await logClimb(TWIN);
    await keepPrivate(await logClimb(SOME), SOME);

    expect((await ask(VIEWER)).climberCount).toBe(1);
  });

  it('is only answered on the first page', async () => {
    await logClimb(TWIN);
    await logClimb(SOME);
    const first = await ask(VIEWER, { limit: 1 });

    expect((await ask(VIEWER, { limit: 1, cursor: first.cursor })).climberCount).toBeNull();
  });
});

describe('likeMe', () => {
  it('ranks climbers on this climb by the sends they share with the caller', async () => {
    await sendAll(VIEWER, OTHER_CLIMBS);
    await sendAll(TWIN, OTHER_CLIMBS);
    await sendAll(SOME, ['cls-a']);
    const twinLog = await logClimb(TWIN);
    const someLog = await logClimb(SOME);
    await logClimb(NONE);

    const answer = await ask(VIEWER, { likeMe: true });

    expect(answer.items.map(({ uuid, sharedSends }) => ({ uuid, sharedSends }))).toEqual([
      { uuid: twinLog, sharedSends: 3 },
      { uuid: someLog, sharedSends: 1 },
    ]);
    expect(answer).toMatchObject({ cursor: null, hasMore: false, climberCount: null });
    expect(cacheKeys).toEqual([`boardsesh:shared-sends:v1:${BOARD}:${VIEWER}`]);
  });

  it('counts a climb once however often it was sent, and an attempt never', async () => {
    await sendAll(VIEWER, ['cls-a', 'cls-b']);
    await sendAll(TWIN, ['cls-a', 'cls-a']);
    await logClimb(TWIN, { climbUuid: 'cls-b', status: 'attempt' });
    await logClimb(TWIN);

    expect((await ask(VIEWER, { likeMe: true })).items.map((item) => item.sharedSends)).toEqual([1]);
  });

  it('gives each climber one row, their newest log here, with the other filters applied', async () => {
    await sendAll(VIEWER, ['cls-a']);
    await sendAll(TWIN, ['cls-a']);
    const noted = await logClimb(TWIN, { comment: 'reachy' });
    const newest = await logClimb(TWIN);

    expect((await ask(VIEWER, { likeMe: true })).items.map((item) => item.uuid)).toEqual([newest]);
    expect((await ask(VIEWER, { likeMe: true, withNotes: true })).items.map((item) => item.uuid)).toEqual([noted]);
  });

  it('never counts a send its author keeps to themselves', async () => {
    await sendAll(VIEWER, ['cls-a', 'cls-b']);
    await sendAll(TWIN, ['cls-a']);
    await keepPrivate(await logClimb(TWIN, { climbUuid: 'cls-b' }), TWIN);
    await logClimb(TWIN);

    expect((await ask(VIEWER, { likeMe: true })).items.map((item) => item.sharedSends)).toEqual([1]);
  });

  it('lists a private climber only for somebody they let follow them', async () => {
    await goPrivate(PRIVATE);
    await sendAll(VIEWER, ['cls-a']);
    await sendAll(PRIVATE, ['cls-a']);
    // Readable by everybody, so the log's own privacy cannot be what hides them.
    await republish(await logClimb(PRIVATE), PRIVATE);

    expect((await ask(VIEWER)).items.map((item) => item.userId)).toEqual([PRIVATE]);
    expect((await ask(VIEWER, { likeMe: true })).items).toEqual([]);
    // Left out of the stored list too, not only off this page.
    expect([...cachedLists.values()]).toEqual([{ rows: [], complete: true }]);
    await db.insert(dbSchema.userFollows).values({ followerId: VIEWER, followingId: PRIVATE });
    cachedLists.clear();
    expect((await ask(VIEWER, { likeMe: true })).items.map((item) => item.userId)).toEqual([PRIVATE]);
  });

  it('drops a climber who went private after the list was cached', async () => {
    await sendAll(VIEWER, ['cls-a']);
    await sendAll(TWIN, ['cls-a']);
    const log = await logClimb(TWIN);
    expect((await ask(VIEWER, { likeMe: true })).items.map((item) => item.uuid)).toEqual([log]);

    await goPrivate(TWIN);
    await republish(log, TWIN);

    expect((await ask(VIEWER)).items.map((item) => item.uuid)).toEqual([log]);
    expect((await ask(VIEWER, { likeMe: true })).items).toEqual([]);
  });

  it("never compares somebody else's draft, and does compare a climb we have no row for", async () => {
    await db.execute(sql`UPDATE board_climbs SET is_draft = true, user_id = ${TWIN} WHERE uuid = 'cls-a'`);
    await sendAll(VIEWER, ['cls-a']);
    await sendAll(TWIN, ['cls-a']);
    await logClimb(TWIN);
    expect((await ask(VIEWER, { likeMe: true })).items).toEqual([]);

    await sendAll(VIEWER, ['cls-not-synced-yet']);
    await sendAll(TWIN, ['cls-not-synced-yet']);
    cachedLists.clear();
    expect((await ask(VIEWER, { likeMe: true })).items.map((item) => item.sharedSends)).toEqual([1]);
  });

  it('is empty signed out, with no sends, and on a spray wall', async () => {
    await sendAll(TWIN, ['cls-a']);
    await logClimb(TWIN);

    expect((await ask(null, { likeMe: true })).items).toEqual([]);
    expect((await ask(VIEWER, { likeMe: true })).items).toEqual([]);
    cacheKeys.length = 0;
    expect((await ask(VIEWER, { likeMe: true, boardType: 'spray' })).items).toEqual([]);
    expect(cacheKeys).toEqual([]);
  });

  it('leaves shared sends off every other read', async () => {
    await sendAll(VIEWER, ['cls-a']);
    await sendAll(TWIN, ['cls-a']);
    await logClimb(TWIN);

    expect((await ask(VIEWER)).items.map((item) => item.sharedSends)).toEqual([null]);
    expect(cacheKeys).toEqual([]);
  });
});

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
  await seedClimbs([CLIMB, ...OTHER_CLIMBS]);
});

function seedClimbs(uuids: string[]) {
  return db.insert(dbSchema.boardClimbs).values(
    uuids.map((uuid) => ({
      uuid,
      boardType: BOARD,
      layoutId: 1,
      name: uuid,
      frames: 'p1r1',
      isDraft: false,
      isListed: true,
      createdAt: '2024-01-01',
    })),
  );
}

describe('likes and replies on a log', () => {
  const like = (userId: string, entityId: string) =>
    db.insert(dbSchema.votes).values({ userId, entityType: 'tick', entityId, value: 1 });
  const reply = (userId: string, entityId: string, uuid: string, deletedAt: Date | null = null) =>
    db.insert(dbSchema.comments).values({ uuid, userId, entityType: 'tick', entityId, body: 'Same here', deletedAt });

  it("counts each log's own likes and says which one the caller liked", async () => {
    const liked = await logClimb(TWIN, { comment: 'Heel hook' });
    const plain = await logClimb(SOME, { comment: 'Match' });
    await like(VIEWER, liked);
    await like(NONE, liked);
    // The test schema has no vote_counts trigger: write the tally it would keep.
    await db
      .insert(dbSchema.voteCounts)
      .values({ entityType: 'tick', entityId: liked, upvotes: 2, score: 2, createdAt: new Date() });

    const byUuid = new Map((await ask(VIEWER)).items.map((item) => [item.uuid, item]));
    expect(byUuid.get(liked)).toMatchObject({ upvotes: 2, userVote: 1 });
    expect(byUuid.get(plain)).toMatchObject({ upvotes: 0, userVote: 0 });
    expect(await ask(null)).toMatchObject({ items: [], climberCount: null });
  });

  it('counts replies the caller may read, and never a deleted one', async () => {
    const log = await logClimb(TWIN, { comment: 'Heel hook' });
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
    const log = await logClimb(TWIN, { comment: 'Heel hook' });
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
      // The legacy anonymous document must not reach the database.
      expect(transaction).not.toHaveBeenCalled();
      const legacy = await execute({
        schema,
        document: parse('query ($input: ClimbLogsInput!) { climbLogs(input: $input) { items { uuid } hasMore } }'),
        variableValues: { input: { boardType: BOARD, climbUuid: CLIMB } },
        contextValue: { connectionId: 'conn-old', isAuthenticated: true, userId: VIEWER },
      });
      expect(legacy.errors).toBeUndefined();
      expect(legacy.data?.climbLogs).toMatchObject({ items: [{ uuid: log }] });
      // One live overlap read, one page. No social counts or distinct-person count.
      expect(transaction).toHaveBeenCalledTimes(2);
      const { checkRateLimit } = await import('../utils/rate-limiter');
      expect(checkRateLimit).toHaveBeenCalledWith(`${VIEWER}:climbLogs`, 180);
    } finally {
      select.mockRestore();
      transaction.mockRestore();
    }
  });
});

describe('climberCount', () => {
  it('is null when the count fails, and the logs still load', async () => {
    const log = await logClimb(TWIN, { comment: 'Heel hook' });
    const transaction = vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('statement timeout'));
    try {
      const answer = await ask(VIEWER, { withNotes: true });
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
    await db.insert(dbSchema.userFollows).values({ followerId: VIEWER, followingId: TWIN });
    await logClimb(TWIN);
    await logClimb(TWIN);
    await logClimb(SOME, { comment: 'reachy' });

    expect((await ask(VIEWER, { latestPerClimber: true, limit: 1 })).climberCount).toBe(2);
    expect((await ask(VIEWER, { withNotes: true })).climberCount).toBe(1);
  });

  it('leaves out a log the caller may not read', async () => {
    await logClimb(TWIN, { comment: 'Heel hook' });
    await keepPrivate(await logClimb(SOME), SOME);

    expect((await ask(VIEWER)).climberCount).toBe(1);
  });

  it('is only answered on the first page', async () => {
    await logClimb(TWIN, { comment: 'Heel hook' });
    await logClimb(SOME, { comment: 'Match' });
    const first = await ask(VIEWER, { limit: 1 });

    expect((await ask(VIEWER, { limit: 1, cursor: first.cursor })).climberCount).toBeNull();
  });
});

describe('likeMe', () => {
  beforeEach(async () => {
    // One shared climb short of the cut. A flash at a different angle counts.
    await seedClimbs(Array.from({ length: 49 }, (_, index) => `cls-base-${index + 1}`));
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at)
      SELECT 'cls-base-' || climber || num, climber, 'kilter', 'cls-base-' || num,
             CASE WHEN climber = ${VIEWER} THEN 20 ELSE 45 END, 'flash', '2026-05-01'
      FROM unnest(ARRAY[${VIEWER}, ${TWIN}, ${SOME}, ${PRIVATE}]::text[]) AS climber
      CROSS JOIN generate_series(1, 49) AS num
    `);
  });

  it('requires 50 distinct shared sends in both lists and revokes access when one is hidden', async () => {
    await logClimb(VIEWER, { climbUuid: 'cls-a' });
    await logClimb(TWIN, { climbUuid: 'cls-a', status: 'attempt' });
    await logClimb(TWIN, { climbUuid: 'cls-base-49', angle: 40 });
    await logClimb(TWIN, { climbUuid: 'cls-a', boardType: 'tension' });
    const log = await logClimb(TWIN);
    expect(await ask(VIEWER)).toMatchObject({ items: [], climberCount: 0 });
    expect((await ask(VIEWER, { likeMe: true })).items).toEqual([]);

    const fiftieth = await logClimb(TWIN, { climbUuid: 'cls-a' });
    expect(await ask(VIEWER)).toMatchObject({ items: [{ uuid: log, sharedSends: null }], climberCount: 1 });
    expect((await ask(VIEWER, { likeMe: true })).items).toMatchObject([{ uuid: log, sharedSends: 50 }]);

    await keepPrivate(fiftieth, TWIN);
    expect(await ask(VIEWER, { latestPerClimber: true })).toMatchObject({ items: [], climberCount: 0 });
    expect((await ask(VIEWER, { likeMe: true })).items).toEqual([]);
  });

  it('ranks climbers on this climb by the sends they share with the caller', async () => {
    await sendAll(VIEWER, OTHER_CLIMBS);
    await sendAll(TWIN, OTHER_CLIMBS);
    await sendAll(SOME, ['cls-a']);
    const twinLog = await logClimb(TWIN);
    const someLog = await logClimb(SOME);
    await logClimb(NONE);

    const answer = await ask(VIEWER, { likeMe: true });

    expect(answer.items.map(({ uuid, sharedSends }) => ({ uuid, sharedSends }))).toEqual([
      { uuid: twinLog, sharedSends: 52 },
      { uuid: someLog, sharedSends: 50 },
    ]);
    expect(answer).toMatchObject({ cursor: null, hasMore: false, climberCount: null });
    expect((await ask(VIEWER, { likeMe: true, limit: 1 })).items[0].uuid).toBe(twinLog);
  });

  it('counts a climb once however often it was sent, and an attempt never', async () => {
    await sendAll(VIEWER, ['cls-a', 'cls-b']);
    await sendAll(TWIN, ['cls-a', 'cls-a']);
    await logClimb(TWIN, { climbUuid: 'cls-b', status: 'attempt' });
    await logClimb(TWIN);

    expect((await ask(VIEWER, { likeMe: true })).items.map((item) => item.sharedSends)).toEqual([50]);
  });

  it('recognises logs under an old UUID and counts a merged climb only once', async () => {
    await db.insert(dbSchema.boardClimbAliases).values(
      [CLIMB, 'cls-a'].map((canonicalUuid) => ({
        boardType: BOARD,
        canonicalUuid,
        aliasUuid: canonicalUuid + '-old',
        source: 'aurora',
      })),
    );
    await sendAll(VIEWER, ['cls-a-old', 'cls-a']);
    await sendAll(TWIN, ['cls-a-old', 'cls-a']);
    const log = await logClimb(TWIN, { climbUuid: CLIMB + '-old' });
    expect(await ask(VIEWER)).toMatchObject({ items: [{ uuid: log }], climberCount: 1 });
    expect((await ask(VIEWER, { likeMe: true })).items).toMatchObject([{ uuid: log, sharedSends: 50 }]);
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

    expect((await ask(VIEWER, { likeMe: true })).items.map((item) => item.sharedSends)).toEqual([50]);
  });

  it('lists a private climber only for somebody they let follow them', async () => {
    await goPrivate(PRIVATE);
    await sendAll(VIEWER, ['cls-a']);
    await sendAll(PRIVATE, ['cls-a']);
    // Readable by everybody, so the log's own privacy cannot be what hides them.
    await republish(await logClimb(PRIVATE, { comment: 'Public note' }), PRIVATE);

    expect(await ask(VIEWER)).toMatchObject({ items: [], climberCount: 0 });
    expect((await ask(VIEWER, { withNotes: true })).items).toEqual([]);
    expect((await ask(VIEWER, { likeMe: true })).items).toEqual([]);
    await db.insert(dbSchema.userFollows).values({ followerId: VIEWER, followingId: PRIVATE });
    expect((await ask(VIEWER, { likeMe: true })).items.map((item) => item.userId)).toEqual([PRIVATE]);
  });

  it('drops a climber who went private between two requests', async () => {
    await sendAll(VIEWER, ['cls-a']);
    await sendAll(TWIN, ['cls-a']);
    const log = await logClimb(TWIN, { comment: 'Public note' });
    expect((await ask(VIEWER, { likeMe: true })).items.map((item) => item.uuid)).toEqual([log]);

    await goPrivate(TWIN);
    await republish(log, TWIN);

    expect(await ask(VIEWER)).toMatchObject({ items: [], climberCount: 0 });
    expect((await ask(VIEWER, { likeMe: true })).items).toEqual([]);
  });

  it.each([
    ['missing', sql`DELETE FROM board_climbs WHERE uuid = 'cls-a'`],
    ['draft', sql`UPDATE board_climbs SET is_draft = true, user_id = ${TWIN} WHERE uuid = 'cls-a'`],
    ['unlisted', sql`UPDATE board_climbs SET is_listed = false WHERE uuid = 'cls-a'`],
    ['hidden', sql`UPDATE board_climbs SET is_hidden = true WHERE uuid = 'cls-a'`],
  ] as const)('revokes access when the fiftieth climb is %s', async (_, change) => {
    await sendAll(VIEWER, ['cls-a']);
    await sendAll(TWIN, ['cls-a']);
    const log = await logClimb(TWIN);
    expect((await ask(VIEWER, { likeMe: true })).items).toMatchObject([{ uuid: log, sharedSends: 50 }]);
    await db.execute(change);
    expect(await ask(VIEWER)).toMatchObject({ items: [], climberCount: 0 });
    expect((await ask(VIEWER, { likeMe: true })).items).toEqual([]);
  });

  it('cannot count a suppressed Aurora twin when its surviving send is private', async () => {
    await sendAll(VIEWER, ['cls-a']);
    const twin = {
      climbUuid: 'cls-a',
      origin: 'aurora_pull' as const,
      auroraType: 'ascents' as const,
      climbedAt: '2026-05-01T18:00:00.000Z',
    };
    const kept = await logClimb(TWIN, { ...twin, auroraId: 'cls-aurora-1' });
    await logClimb(TWIN, { ...twin, auroraId: 'cls-aurora-2' });
    const log = await logClimb(TWIN);
    expect((await ask(VIEWER, { likeMe: true })).items).toMatchObject([{ uuid: log, sharedSends: 50 }]);
    await keepPrivate(kept, TWIN);
    expect(await ask(VIEWER)).toMatchObject({ items: [], climberCount: 0 });
    expect((await ask(VIEWER, { likeMe: true })).items).toEqual([]);
  });

  it('is empty signed out, with no sends, and on a spray wall', async () => {
    await sendAll(TWIN, ['cls-a']);
    await logClimb(TWIN);

    expect((await ask(null, { likeMe: true })).items).toEqual([]);
    expect((await ask(VIEWER, { likeMe: true })).items).toEqual([]);
    expect((await ask(VIEWER, { likeMe: true, boardType: 'spray' })).items).toEqual([]);
  });

  it('leaves shared sends off every other read', async () => {
    await sendAll(VIEWER, ['cls-a']);
    await sendAll(TWIN, ['cls-a']);
    await logClimb(TWIN);

    expect((await ask(VIEWER)).items.map((item) => item.sharedSends)).toEqual([null]);
  });
});

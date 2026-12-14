import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { v4 as uuidv4 } from 'uuid';
import { sql } from 'drizzle-orm';
import type { ConnectionContext, SyncDeletionsResult } from '@boardsesh/shared-schema';

/**
 * Issue #5960 — `deleteClimb`: a setter deletes their own spray climb until
 * somebody has logged it.
 *
 * Three things are pinned here:
 *
 *  - who may delete what (setter only, spray only, no ticks, live wall);
 *  - that every row pointing at the climb goes with it, including other
 *    climbers' favourites and playlist entries, and that the tombstones the
 *    offline pull reads are written;
 *  - the race against `saveTick`, in both orders. The two sides lock the climb
 *    row (`FOR UPDATE` in the delete, `FOR KEY SHARE` inside saveTick's insert
 *    transaction), so a tick and a delete can never both commit.
 *
 * The races are interleaved deterministically, not by timing: one side is held
 * mid-transaction (saveTick through its inferred-session hook, the delete
 * through a row lock this test holds on a favourite it has to remove), and the
 * other side is started only once the first is parked. A wait for "a backend is
 * waiting on a lock" proves the second side blocked rather than slipped past.
 */

const { storedPhotoMetadata, reconcileHold } = vi.hoisted(() => ({
  storedPhotoMetadata: new Map<string, { width: string; height: string }>(),
  reconcileHold: { current: null as null | { entered: () => void; release: Promise<void> } },
}));

vi.mock('../storage/s3', () => ({
  isS3Configured: vi.fn(() => true),
  presignGetObject: vi.fn(async (_bucket: string, key: string) => ({
    url: `https://private.example/${key}?X-Amz-Signature=stub`,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
  })),
  getS3ObjectMetadata: vi.fn(async (_bucket: string, key: string) => {
    const metadata = storedPhotoMetadata.get(key);
    return metadata ? { contentType: 'image/jpeg', contentLength: 1024, lastModified: new Date(), metadata } : null;
  }),
  uploadToS3: vi.fn(async (_bucket: string, _body: Buffer, key: string) => ({ key })),
  // A public wall's publish copies the photo to the public bucket. Without these
  // the copy fails and retries in the background, and a retry still running when
  // the next test's TRUNCATE starts deadlocks against it.
  copyObjectBetweenBuckets: vi.fn(
    async (_source: string, _sourceKey: string, _destination: string, destinationKey: string) => ({
      key: destinationKey,
    }),
  ),
  deleteFromS3: vi.fn(async () => undefined),
  getPublicUrl: vi.fn((_bucket: string, key: string) => `https://media.example/${key}`),
}));

vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../lib/web-revalidate', () => ({ notifyClimbRevalidated: vi.fn(async () => undefined) }));
vi.mock('../utils/rate-limiter', () => ({ checkRateLimit: vi.fn(), resetAllRateLimits: vi.fn() }));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../pubsub/index', () => ({ pubsub: { publishCommentEvent: vi.fn() } }));

// saveTick calls this inside its insert transaction, after the insert. Holding
// it parks a tick that is inserted but not committed, with its climb lock held.
vi.mock('../services/inferred-sessions/reconcile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/inferred-sessions/reconcile')>();
  return {
    ...actual,
    reconcileInferredSessions: async (...args: Parameters<typeof actual.reconcileInferredSessions>) => {
      const hold = reconcileHold.current;
      if (hold) {
        reconcileHold.current = null;
        hold.entered();
        await hold.release;
      }
      return actual.reconcileInferredSessions(...args);
    },
  };
});

import { db } from '../db/client';
import { notifyClimbRevalidated } from '../lib/web-revalidate';
import { sprayWallPhotoKey } from '../handlers/spray-wall-photos';
import { sprayWallMutations, sprayWallQueries } from '../graphql/resolvers/board/spray-walls';
import { climbMutations } from '../graphql/resolvers/climbs/mutations';
import { climbQueries } from '../graphql/resolvers/climbs/queries';
import { climbFieldResolvers } from '../graphql/resolvers/climbs/field-resolvers';
import { deleteClimbMutations } from '../graphql/resolvers/climbs/delete-climb';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { resetClimbStatsPublisherForTests } from '../graphql/resolvers/ticks/debounced-climb-stats-publisher';
import { favoriteMutations } from '../graphql/resolvers/favorites/mutations';
import { playlistMutations } from '../graphql/resolvers/playlists/mutations';
import { socialCommentMutations } from '../graphql/resolvers/social/comments';
import { socialVoteMutations } from '../graphql/resolvers/social/votes';
import { syncQueries } from '../graphql/resolvers/sync/queries';

const OWNER = 'dc-owner';
const STRANGER = 'dc-stranger';
const CLIMBER = 'dc-climber';
const ALL_USERS = [OWNER, STRANGER, CLIMBER];
const ANGLE = 40;

const ANCHORS: [number, number][] = [
  [100, 80],
  [900, 120],
  [880, 700],
  [120, 660],
];

const ctxFor = (userId: string): ConnectionContext =>
  ({ connectionId: `conn-${userId}`, isAuthenticated: true, userId }) as unknown as ConnectionContext;

const insertUser = (id: string) =>
  db.execute(sql`
    INSERT INTO "users" (id, email, name, created_at, updated_at)
    VALUES (${id}, ${id + '@test.com'}, ${'User ' + id}, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);

type CreatedWall = { uuid: string; layoutId: number };

/** wall → photo → holds → publish, through the real mutations. Public, so CLIMBER can tick it. */
async function createPublishedWall(): Promise<{ wall: CreatedWall; holdIds: number[] }> {
  const wall = (await sprayWallMutations.createSprayWall(
    {},
    { input: { name: `Wall ${uuidv4().slice(0, 6)}`, angle: ANGLE, isPublic: true } },
    ctxFor(OWNER),
  )) as CreatedWall;
  const photoId = uuidv4();
  storedPhotoMetadata.set(sprayWallPhotoKey(wall.uuid, photoId), { width: '1200', height: '900' });
  const version = (await sprayWallMutations.createSprayWallVersion(
    {},
    { input: { wallUuid: wall.uuid, photoId, anchors: ANCHORS } },
    ctxFor(OWNER),
  )) as { id: string };
  const holds = (await sprayWallMutations.upsertSprayWallHolds(
    {},
    {
      input: {
        wallUuid: wall.uuid,
        versionId: version.id,
        holds: [
          { cx: 100, cy: 120, r: 24 },
          { cx: 300, cy: 400, r: 30 },
          { cx: 520, cy: 560, r: 18 },
        ],
      },
    },
    ctxFor(OWNER),
  )) as Array<{ id: number }>;
  await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: version.id } }, ctxFor(OWNER));
  return { wall, holdIds: holds.map((hold) => hold.id) };
}

async function setClimb(wall: CreatedWall, holdIds: number[], setter = OWNER, isDraft = false): Promise<string> {
  const saved = (await climbMutations.saveClimb(
    {},
    {
      input: {
        boardType: 'spray',
        layoutId: wall.layoutId,
        name: 'Garage crimps',
        isDraft,
        frames: holdIds.map((holdId, index) => `p${holdId}r${[1, 2, 3][index] ?? 2}`).join(''),
        angle: ANGLE,
        userGrade: '6b/V4',
      },
    },
    ctxFor(setter),
  )) as { uuid: string };
  return saved.uuid;
}

const deleteClimb = (userId: string, climbUuid: string, boardType = 'spray') =>
  deleteClimbMutations.deleteClimb({}, { uuid: climbUuid, boardType }, ctxFor(userId));

const saveTick = (userId: string, climbUuid: string) =>
  tickMutations.saveTick(
    {},
    {
      input: {
        boardType: 'spray',
        climbUuid,
        angle: ANGLE,
        status: 'attempt',
        attemptCount: 2,
        isMirror: false,
        isBenchmark: false,
        comment: '',
        climbedAt: new Date().toISOString(),
      },
    },
    ctxFor(userId),
  );

type Outcome = { ok: true } | { ok: false; code: unknown; message: string };

/** Settles to the outcome instead of rejecting, so a race can be inspected after both sides finish. */
const outcomeOf = (promise: Promise<unknown>): Promise<Outcome> =>
  promise.then(
    () => ({ ok: true }) as const,
    (error: { message: string; extensions?: { code?: unknown } }) => ({
      ok: false as const,
      code: error.extensions?.code,
      message: error.message,
    }),
  );

const count = async (query: ReturnType<typeof sql>): Promise<number> => {
  const [row] = (await db.execute(query)) as unknown as Array<{ n: number }>;
  return row.n;
};

const climbExists = async (climbUuid: string) =>
  (await count(sql`SELECT count(*)::int AS n FROM board_climbs WHERE uuid = ${climbUuid}`)) === 1;

const ticksOn = (climbUuid: string) =>
  count(sql`SELECT count(*)::int AS n FROM boardsesh_ticks WHERE climb_uuid = ${climbUuid}`);

/** True once `minimum` other backends in this database are blocked on a lock. */
async function waitForLockWaiters(minimum: number, timeoutMs = 3000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const waiting = await count(sql`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()
    `);
    if (waiting >= minimum) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

/** Resolves when `promise` settles, or when `minimum` lock waiters appear, whichever is first. */
const parkedOrSettled = (promise: Promise<unknown>, minimum: number) =>
  Promise.race([promise.then(() => 'settled' as const), waitForLockWaiters(minimum).then(() => 'parked' as const)]);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** One row in every table that points at the climb without an FK. Returns the ids the asserts need. */
async function seedReferences(climbUuid: string, wall: CreatedWall) {
  const commentUuid = uuidv4();
  const replyUuid = uuidv4();
  const proposalUuid = uuidv4();
  const proposalCommentUuid = uuidv4();
  const playlistUuid = uuidv4();
  const [board] = (await db.execute(sql`SELECT id FROM user_boards WHERE uuid = ${wall.uuid}`)) as unknown as Array<{
    id: number;
  }>;

  await db.execute(sql`
    INSERT INTO comments (uuid, user_id, entity_type, entity_id, body, created_at, updated_at)
    VALUES (${commentUuid}, ${STRANGER}, 'climb', ${climbUuid}, 'Nice line', now(), now())
  `);
  await db.execute(sql`
    INSERT INTO comments (uuid, user_id, entity_type, entity_id, parent_comment_id, body, created_at, updated_at)
    SELECT ${replyUuid}, ${OWNER}, 'climb', ${climbUuid}, id, 'Thanks', now(), now() FROM comments WHERE uuid = ${commentUuid}
  `);
  await db.execute(sql`
    INSERT INTO climb_proposals (uuid, climb_uuid, board_type, angle, proposer_id, type, proposed_value, current_value, status, created_at)
    VALUES (${proposalUuid}, ${climbUuid}, 'spray', ${ANGLE}, ${STRANGER}, 'grade', '6c/V5', '6b/V4', 'open', now())
  `);
  await db.execute(sql`
    INSERT INTO proposal_votes (proposal_id, user_id, value, weight, created_at)
    SELECT id, ${CLIMBER}, 1, 1, now() FROM climb_proposals WHERE uuid = ${proposalUuid}
  `);
  await db.execute(sql`
    INSERT INTO comments (uuid, user_id, entity_type, entity_id, body, created_at, updated_at)
    VALUES (${proposalCommentUuid}, ${STRANGER}, 'proposal', ${proposalUuid}, 'Feels harder', now(), now())
  `);
  await db.execute(sql`
    INSERT INTO votes (user_id, entity_type, entity_id, value, created_at)
    VALUES (${STRANGER}, 'climb', ${climbUuid}, 1, now()), (${CLIMBER}, 'comment', ${commentUuid}, 1, now())
  `);
  await db.execute(sql`
    INSERT INTO vote_counts (entity_type, entity_id, upvotes, downvotes, score, created_at)
    VALUES ('climb', ${climbUuid}, 1, 0, 1, now()), ('comment', ${commentUuid}, 1, 0, 1, now())
  `);
  await db.execute(sql`
    INSERT INTO climb_community_status (climb_uuid, board_type, angle) VALUES (${climbUuid}, 'spray', ${ANGLE})
  `);
  await db.execute(sql`INSERT INTO climb_classic_status (climb_uuid, board_type) VALUES (${climbUuid}, 'spray')`);
  await db.execute(sql`
    INSERT INTO community_settings (scope, scope_key, key, value) VALUES ('climb', ${climbUuid}, 'approval_threshold', '3')
  `);
  await db.execute(sql`
    INSERT INTO notifications (uuid, recipient_id, actor_id, type, entity_type, entity_id, created_at)
    VALUES (${uuidv4()}, ${OWNER}, ${STRANGER}, 'comment_on_climb', 'climb', ${climbUuid}, now()),
           (${uuidv4()}, ${OWNER}, ${STRANGER}, 'proposal_on_your_climb', 'proposal', ${proposalUuid}, now())
  `);
  await db.execute(sql`
    INSERT INTO notifications (uuid, recipient_id, actor_id, type, comment_id, created_at)
    SELECT ${uuidv4()}, ${STRANGER}, ${OWNER}, 'comment_reply', id, now() FROM comments WHERE uuid = ${replyUuid}
  `);
  await db.execute(sql`
    INSERT INTO feed_items (recipient_id, actor_id, type, entity_type, entity_id, created_at)
    VALUES (${CLIMBER}, ${OWNER}, 'new_climb', 'climb', ${climbUuid}, now()),
           (${CLIMBER}, ${STRANGER}, 'comment', 'comment', ${commentUuid}, now()),
           (${CLIMBER}, ${STRANGER}, 'proposal_approved', 'proposal', ${proposalUuid}, now())
  `);
  await db.execute(sql`
    INSERT INTO user_favorites (user_id, board_name, climb_uuid, angle, created_at)
    VALUES (${STRANGER}, 'spray', ${climbUuid}, ${ANGLE}, now())
  `);
  await db.execute(sql`
    INSERT INTO playlists (uuid, board_type, layout_id, name, created_at, updated_at)
    VALUES (${playlistUuid}, 'spray', ${wall.layoutId}, 'Projects', now(), now())
  `);
  await db.execute(sql`
    INSERT INTO playlist_climbs (playlist_id, climb_uuid, angle, position, added_at)
    SELECT id, ${climbUuid}, ${ANGLE}, 0, now() FROM playlists WHERE uuid = ${playlistUuid}
  `);
  await db.execute(sql`
    INSERT INTO board_climb_popularity (board_type, climb_uuid, angle, total_ascensionist_count)
    VALUES ('spray', ${climbUuid}, ${ANGLE}, 0)
  `);
  await db.execute(sql`
    INSERT INTO board_climb_embeddings (board_type, climb_uuid, angle, model_version)
    VALUES ('spray', ${climbUuid}, ${ANGLE}, 'test')
  `);
  const otherClimb = uuidv4();
  await db.execute(sql`
    INSERT INTO board_climb_similar (board_type, climb_uuid, angle, neighbor_uuid, score, rank, model_version)
    VALUES ('spray', ${climbUuid}, ${ANGLE}, ${otherClimb}, 0.9, 1, 'test'),
           ('spray', ${otherClimb}, ${ANGLE}, ${climbUuid}, 0.9, 1, 'test')
  `);
  await db.execute(sql`
    INSERT INTO board_climb_grades (board_type, climb_uuid, angle, confidence, model_version, coeff_version)
    VALUES ('spray', ${climbUuid}, ${ANGLE}, 'low', 'test', 'test')
  `);
  await db.execute(sql`INSERT INTO board_climb_send_stats (board_type, climb_uuid) VALUES ('spray', ${climbUuid})`);
  await db.execute(sql`
    INSERT INTO board_climb_events (board_id, board_type, climb_uuid, angle, seq, confirmed_at)
    VALUES (${board.id}, 'spray', ${climbUuid}, ${ANGLE}, 1, now())
  `);
  await db.execute(sql`
    INSERT INTO climb_stats_recompute_pending (board_type, climb_uuid, angle) VALUES ('spray', ${climbUuid}, ${ANGLE})
  `);
  await db.execute(sql`
    INSERT INTO board_climb_ratings (board_type, climb_uuid, angle, user_id) VALUES ('spray', ${climbUuid}, ${ANGLE}, ${CLIMBER})
  `);
  await db.execute(sql`
    INSERT INTO board_beta_links (board_type, climb_uuid, link) VALUES ('spray', ${climbUuid}, 'https://www.instagram.com/p/abc123/')
  `);

  return { commentUuid, replyUuid, proposalUuid, proposalCommentUuid, otherClimb };
}

/** Row counts per table for everything `seedReferences` writes, keyed for a readable diff on failure. */
async function referenceCounts(climbUuid: string, ids: Awaited<ReturnType<typeof seedReferences>>) {
  const entityIds = [climbUuid, ids.proposalUuid, ids.commentUuid, ids.replyUuid, ids.proposalCommentUuid];
  const inEntities = sql.join(
    entityIds.map((id) => sql`${id}`),
    sql`, `,
  );
  return {
    comments: await count(sql`SELECT count(*)::int AS n FROM comments WHERE entity_id IN (${inEntities})`),
    climb_proposals: await count(sql`SELECT count(*)::int AS n FROM climb_proposals WHERE climb_uuid = ${climbUuid}`),
    proposal_votes: await count(sql`SELECT count(*)::int AS n FROM proposal_votes`),
    votes: await count(sql`SELECT count(*)::int AS n FROM votes WHERE entity_id IN (${inEntities})`),
    vote_counts: await count(sql`SELECT count(*)::int AS n FROM vote_counts WHERE entity_id IN (${inEntities})`),
    climb_community_status: await count(
      sql`SELECT count(*)::int AS n FROM climb_community_status WHERE climb_uuid = ${climbUuid}`,
    ),
    climb_classic_status: await count(
      sql`SELECT count(*)::int AS n FROM climb_classic_status WHERE climb_uuid = ${climbUuid}`,
    ),
    community_settings: await count(
      sql`SELECT count(*)::int AS n FROM community_settings WHERE scope = 'climb' AND scope_key = ${climbUuid}`,
    ),
    notifications: await count(sql`SELECT count(*)::int AS n FROM notifications`),
    feed_items: await count(sql`SELECT count(*)::int AS n FROM feed_items`),
    user_favorites: await count(sql`SELECT count(*)::int AS n FROM user_favorites WHERE climb_uuid = ${climbUuid}`),
    playlist_climbs: await count(sql`SELECT count(*)::int AS n FROM playlist_climbs WHERE climb_uuid = ${climbUuid}`),
    board_climb_popularity: await count(
      sql`SELECT count(*)::int AS n FROM board_climb_popularity WHERE climb_uuid = ${climbUuid}`,
    ),
    board_climb_embeddings: await count(
      sql`SELECT count(*)::int AS n FROM board_climb_embeddings WHERE climb_uuid = ${climbUuid}`,
    ),
    board_climb_similar: await count(
      sql`SELECT count(*)::int AS n FROM board_climb_similar WHERE climb_uuid = ${climbUuid} OR neighbor_uuid = ${climbUuid}`,
    ),
    board_climb_grades: await count(
      sql`SELECT count(*)::int AS n FROM board_climb_grades WHERE climb_uuid = ${climbUuid}`,
    ),
    board_climb_send_stats: await count(
      sql`SELECT count(*)::int AS n FROM board_climb_send_stats WHERE climb_uuid = ${climbUuid}`,
    ),
    board_climb_events: await count(
      sql`SELECT count(*)::int AS n FROM board_climb_events WHERE climb_uuid = ${climbUuid}`,
    ),
    climb_stats_recompute_pending: await count(
      sql`SELECT count(*)::int AS n FROM climb_stats_recompute_pending WHERE climb_uuid = ${climbUuid}`,
    ),
    board_climb_ratings: await count(
      sql`SELECT count(*)::int AS n FROM board_climb_ratings WHERE climb_uuid = ${climbUuid}`,
    ),
    board_beta_links: await count(sql`SELECT count(*)::int AS n FROM board_beta_links WHERE climb_uuid = ${climbUuid}`),
    // board_climb_holds is left out: it goes by the FK cascade from board_climbs
    // in production (migration 0025), which the test schema does not model.
  };
}

beforeEach(async () => {
  await resetClimbStatsPublisherForTests();
  await db.execute(sql`
    TRUNCATE TABLE "spray_walls", "user_boards", "board_climbs", "board_climb_holds", "board_climb_stats",
                   "board_climb_stats_history", "board_layouts", "board_product_sizes",
                   "board_product_sizes_layouts_sets", "board_holes", "board_placements",
                   "board_difficulty_grades", "boardsesh_ticks", "climb_proposals", "proposal_votes",
                   "comments", "votes", "vote_counts", "feed_items", "notifications", "community_settings",
                   "climb_community_status", "climb_classic_status", "user_favorites", "playlists",
                   "playlist_climbs", "board_climb_popularity", "board_climb_embeddings", "board_climb_similar",
                   "board_climb_grades", "board_climb_send_stats", "board_climb_events",
                   "climb_stats_recompute_pending", "board_climb_ratings", "board_beta_links", "sync_deletions",
                   "playlist_ownership", "climb_mutation_receipts"
    RESTART IDENTITY CASCADE
  `);
  await db.execute(sql`ALTER SEQUENCE spray_wall_catalog_id_seq RESTART WITH 1`);
  await db.execute(sql`ALTER SEQUENCE spray_hold_catalog_id_seq RESTART WITH 1`);
  await Promise.all(ALL_USERS.map(insertUser));
  await db.execute(sql`
    INSERT INTO board_difficulty_grades (board_type, difficulty, boulder_name, route_name, is_listed)
    VALUES ('spray', 10, '4a/V0', '5b/5.9', true), ('spray', 18, '6b/V4', '7a/5.11d', true)
    ON CONFLICT (board_type, difficulty) DO NOTHING
  `);
  reconcileHold.current = null;
});

afterEach(async () => {
  await resetClimbStatsPublisherForTests();
});

describe('deleteClimb: who may delete what', () => {
  it('lets the setter delete an unticked published climb, and the climb is gone', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);

    await expect(deleteClimb(OWNER, climbUuid)).resolves.toBe(true);
    expect(await climbExists(climbUuid)).toBe(false);
  });

  it('refuses while anybody else has a tick on it', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);
    await saveTick(CLIMBER, climbUuid);

    expect(await outcomeOf(deleteClimb(OWNER, climbUuid))).toMatchObject({ ok: false, code: 'CLIMB_HAS_TICKS' });
    expect(await climbExists(climbUuid)).toBe(true);
  });

  it("refuses while the setter's own tick is on it", async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);
    await saveTick(OWNER, climbUuid);

    expect(await outcomeOf(deleteClimb(OWNER, climbUuid))).toMatchObject({ ok: false, code: 'CLIMB_HAS_TICKS' });
    expect(await climbExists(climbUuid)).toBe(true);
  });

  it('answers somebody else exactly as it answers a uuid with no climb', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);

    const stranger = await outcomeOf(deleteClimb(STRANGER, climbUuid));
    const missing = await outcomeOf(deleteClimb(OWNER, uuidv4()));
    expect(stranger).toEqual({ ok: false, code: 'CLIMB_NOT_FOUND', message: 'Climb not found' });
    expect(missing).toEqual(stranger);
    expect(await climbExists(climbUuid)).toBe(true);
  });

  it('refuses a climb on any other board, even the caller’s own', async () => {
    const climbUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, user_id, name, is_draft, is_listed)
      VALUES (${climbUuid}, 'kilter', 1, ${OWNER}, 'Catalogue climb', false, true)
    `);

    expect(await outcomeOf(deleteClimb(OWNER, climbUuid, 'kilter'))).toMatchObject({
      ok: false,
      code: 'CLIMB_DELETE_NOT_ALLOWED',
    });
    expect(await climbExists(climbUuid)).toBe(true);
  });

  it('refuses on an archived wall', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);
    await db.execute(sql`UPDATE spray_walls SET archived_at = now() WHERE board_uuid = ${wall.uuid}`);

    expect(await outcomeOf(deleteClimb(OWNER, climbUuid))).toMatchObject({ ok: false, code: 'SPRAY_WALL_ARCHIVED' });
    expect(await climbExists(climbUuid)).toBe(true);
  });

  it('turns a later tick on the deleted climb into CLIMB_NOT_FOUND, which the drainer dead-letters', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);
    await deleteClimb(OWNER, climbUuid);

    expect(await outcomeOf(saveTick(CLIMBER, climbUuid))).toMatchObject({ ok: false, code: 'CLIMB_NOT_FOUND' });
    expect(await ticksOn(climbUuid)).toBe(0);
  });
});

describe('deleteClimb: what goes with the climb', () => {
  it('removes every row that points at it, and leaves the refusal path untouched', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);
    const ids = await seedReferences(climbUuid, wall);

    const before = await referenceCounts(climbUuid, ids);
    // Every table is seeded, so an all-zero "after" proves a delete, not an empty table.
    for (const [table, rows] of Object.entries(before)) {
      expect({ table, seeded: rows > 0 }).toEqual({ table, seeded: true });
    }

    await deleteClimb(OWNER, climbUuid);

    const after = await referenceCounts(climbUuid, ids);
    expect(after).toEqual(Object.fromEntries(Object.keys(before).map((table) => [table, 0])));
  });

  it('keeps every reference when the delete is refused', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);
    const ids = await seedReferences(climbUuid, wall);
    await saveTick(CLIMBER, climbUuid);
    const before = await referenceCounts(climbUuid, ids);

    await outcomeOf(deleteClimb(OWNER, climbUuid));

    expect(await referenceCounts(climbUuid, ids)).toEqual(before);
  });

  it('writes an unscoped climb tombstone and a favourite tombstone scoped to the climber who starred it', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);
    await seedReferences(climbUuid, wall);

    await deleteClimb(OWNER, climbUuid);

    const tombstones = (await db.execute(sql`
      SELECT table_name, record_id, user_id FROM sync_deletions
      WHERE table_name IN ('board_climbs', 'user_favorites') ORDER BY table_name
    `)) as unknown as Array<{ table_name: string; record_id: string; user_id: string | null }>;
    expect(tombstones).toEqual([
      { table_name: 'board_climbs', record_id: climbUuid, user_id: null },
      { table_name: 'user_favorites', record_id: `spray:${climbUuid}:${ANGLE}`, user_id: STRANGER },
    ]);
  });
});

describe('deleteClimb against a concurrent saveTick', () => {
  it('retains a shared draft when another climber logs while draft deletion waits', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds, OWNER, true);
    const entered = deferred();
    const release = deferred();
    reconcileHold.current = { entered: entered.resolve, release: release.promise };
    const tick = outcomeOf(saveTick(CLIMBER, climbUuid));
    await entered.promise;
    const deletion = outcomeOf(
      climbMutations.deleteDraftClimb({}, { uuid: climbUuid, boardType: 'spray' }, ctxFor(OWNER)),
    );
    const deleteState = await parkedOrSettled(deletion, 1);
    release.resolve();
    expect(await tick).toEqual({ ok: true });
    expect(await deletion).toMatchObject({ ok: false, code: 'CLIMB_HAS_TICKS' });
    expect(deleteState).toBe('parked');
    expect(await climbExists(climbUuid)).toBe(true);
    expect(await ticksOn(climbUuid)).toBe(1);
  });

  it('tick first: the delete waits for the tick to commit, then refuses', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);

    // Park saveTick after its insert, inside its transaction.
    const entered = deferred();
    const release = deferred();
    reconcileHold.current = { entered: entered.resolve, release: release.promise };
    const tick = outcomeOf(saveTick(CLIMBER, climbUuid));
    await entered.promise;

    const deletion = outcomeOf(deleteClimb(OWNER, climbUuid));
    // With the tick's row lock in place the delete blocks on it. Without it, the
    // delete does not wait: it sees no committed tick and goes straight through.
    const deleteState = await parkedOrSettled(deletion, 1);
    release.resolve();

    expect(await tick).toEqual({ ok: true });
    expect(await deletion).toMatchObject({ ok: false, code: 'CLIMB_HAS_TICKS' });
    expect(deleteState).toBe('parked');
    expect(await climbExists(climbUuid)).toBe(true);
    expect(await ticksOn(climbUuid)).toBe(1);
  });

  it('delete first: the tick waits for the delete to commit, then is refused', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);
    await db.execute(sql`
      INSERT INTO user_favorites (user_id, board_name, climb_uuid, angle, created_at)
      VALUES (${STRANGER}, 'spray', ${climbUuid}, ${ANGLE}, now())
    `);

    // Park the delete after it has locked the climb and counted ticks: it has to
    // remove this favourite, and this transaction holds the favourite's row.
    const holding = deferred();
    const release = deferred();
    const holder = db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM user_favorites WHERE climb_uuid = ${climbUuid} FOR UPDATE`);
      holding.resolve();
      await release.promise;
    });
    await holding.promise;

    const deletion = outcomeOf(deleteClimb(OWNER, climbUuid));
    expect(await waitForLockWaiters(1)).toBe(true);

    const tick = outcomeOf(saveTick(CLIMBER, climbUuid));
    // With the delete's row lock in place, the tick blocks on it (a second waiter).
    // Without it, or without saveTick's in-transaction re-check, the tick commits.
    const tickState = await parkedOrSettled(tick, 2);
    release.resolve();
    await holder;

    expect(await deletion).toEqual({ ok: true });
    expect(await tick).toMatchObject({ ok: false, code: 'CLIMB_NOT_FOUND' });
    expect(tickState).toBe('parked');
    expect(await climbExists(climbUuid)).toBe(false);
    expect(await ticksOn(climbUuid)).toBe(0);
  });
});

describe('shared spray drafts', () => {
  it('lists wall drafts for wall readers while the creator draft list stays personal', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const draftUuid = await setClimb(wall, holdIds, OWNER, true);
    const input = {
      boardName: 'spray',
      layoutId: wall.layoutId,
      sizeId: wall.layoutId,
      setIds: '1',
      angle: ANGLE,
      onlyDrafts: true,
      draftScope: 'WALL' as const,
    };
    for (const viewer of [
      ctxFor(STRANGER),
      { ...ctxFor(STRANGER), userId: null, isAuthenticated: false } as unknown as ConnectionContext,
    ]) {
      const shared = await climbQueries.searchClimbs({}, { input }, viewer);
      expect((await climbFieldResolvers.climbs(shared)).map((climb) => climb.uuid)).toEqual([draftUuid]);
      expect(await climbFieldResolvers.totalCount(shared)).toBe(1);
    }
    const own = await climbQueries.searchClimbs({}, { input: { ...input, draftScope: 'OWN' } }, ctxFor(STRANGER));
    expect(await climbFieldResolvers.climbs(own)).toEqual([]);
    expect(await climbFieldResolvers.totalCount(own)).toBe(0);
    await expect(
      climbMutations.updateClimb(
        {},
        { input: { uuid: draftUuid, boardType: 'spray', name: 'Someone else edit' } },
        ctxFor(STRANGER),
      ),
    ).rejects.toThrow();
  });

  it('downloads shared drafts only with the matching unlisted wall capability', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const draftUuid = await setClimb(wall, holdIds, OWNER, true);
    await db.execute(sql`INSERT INTO board_climb_grades (board_type, climb_uuid, angle, local_grade, confidence, ascensionist_count, model_version, coeff_version)
      VALUES ('spray', ${draftUuid}, ${ANGLE}, 18, 'low', 1, 'test', 'test')`);
    await db.execute(sql`UPDATE user_boards SET is_public = false, is_unlisted = true WHERE uuid = ${wall.uuid}`);
    const scope = { boardType: 'spray', layoutId: wall.layoutId, sizeId: wall.layoutId, limit: 500 };
    for (const query of [
      syncQueries.syncClimbs,
      syncQueries.syncClimbStats,
      syncQueries.syncClimbGrades,
      syncQueries.syncSprayWalls,
    ]) {
      expect((await query({}, scope, ctxFor(STRANGER))).documents).toEqual([]);
      expect((await query({}, { ...scope, sprayWallUuid: uuidv4() }, ctxFor(STRANGER))).documents).toEqual([]);
      expect((await query({}, { ...scope, sprayWallUuid: wall.uuid }, ctxFor(STRANGER))).documents).toHaveLength(1);
    }
    expect(await sprayWallQueries.sprayWallByLayout({}, { layoutId: wall.layoutId }, ctxFor(STRANGER))).toBeNull();
    expect(
      await sprayWallQueries.sprayWallByLayout(
        {},
        { layoutId: wall.layoutId, sprayWallUuid: wall.uuid },
        ctxFor(STRANGER),
      ),
    ).toMatchObject({ uuid: wall.uuid });
    await db.execute(sql`UPDATE spray_walls SET hidden_at = now() WHERE board_uuid = ${wall.uuid}`);
    for (const query of [
      syncQueries.syncClimbs,
      syncQueries.syncClimbStats,
      syncQueries.syncClimbGrades,
      syncQueries.syncSprayWalls,
    ]) {
      expect((await query({}, { ...scope, sprayWallUuid: wall.uuid }, ctxFor(STRANGER))).documents).toEqual([]);
    }
  });
});

describe('deleteClimb on an archived wall', () => {
  it('still lets the setter clear a draft, as deleteDraftClimb does', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const draftUuid = await setClimb(wall, holdIds, OWNER, true);
    await db.execute(sql`UPDATE spray_walls SET archived_at = now() WHERE board_uuid = ${wall.uuid}`);

    await expect(deleteClimb(OWNER, draftUuid)).resolves.toBe(true);
    expect(await climbExists(draftUuid)).toBe(false);
  });
});

/**
 * Issue #6150: a draft reaches only its setter, so its deletion tombstone is
 * scoped to them. It used to be NULL-scoped like a published climb's, and
 * syncDeletions handed the uuid of a climb nobody else could read to every
 * signed-in phone.
 */
describe('draft deletion tombstones follow the board draft audience', () => {
  type Tombstone = { table_name: string; record_id: string; user_id: string | null };

  const climbTombstones = async (climbUuid: string): Promise<Tombstone[]> =>
    (await db.execute(sql`
      SELECT table_name, record_id, user_id FROM sync_deletions
      WHERE table_name = 'board_climbs' AND record_id = ${climbUuid}
    `)) as unknown as Tombstone[];

  const statsTombstones = async (climbUuid: string): Promise<Tombstone[]> =>
    (await db.execute(sql`
      SELECT table_name, record_id, user_id FROM sync_deletions
      WHERE table_name = 'board_climb_stats' AND record_id LIKE ${`%:${climbUuid}:%`}
    `)) as unknown as Tombstone[];

  const statsRowCount = async (climbUuid: string): Promise<number> => {
    const [row] = (await db.execute(sql`
      SELECT count(*)::int AS stats_rows FROM board_climb_stats WHERE climb_uuid = ${climbUuid}
    `)) as unknown as Array<{ stats_rows: number }>;
    return row.stats_rows;
  };

  const pulledDeletionIds = async (userId: string): Promise<string[]> => {
    const page = (await syncQueries.syncDeletions(
      undefined,
      { cursor: null, limit: 500 },
      ctxFor(userId),
    )) as SyncDeletionsResult;
    return page.deletions.map((deletion) => deletion.recordId);
  };

  const insertCatalogueDraft = async (climbUuid: string, setter: string | null) => {
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, user_id, name, is_draft, is_listed)
      VALUES (${climbUuid}, 'kilter', 1, ${setter}, 'Draft project', true, false)
    `);
  };

  it('deleteClimb broadcasts a shared spray draft tombstone', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const draftUuid = await setClimb(wall, holdIds, OWNER, true);

    await deleteClimb(OWNER, draftUuid);

    expect(await climbTombstones(draftUuid)).toEqual([
      { table_name: 'board_climbs', record_id: draftUuid, user_id: null },
    ]);
  });

  it('broadcasts a shared spray draft stats tombstone', async () => {
    const { wall, holdIds } = await createPublishedWall();
    // setClimb passes a userGrade, so saveClimb seeds a board_climb_stats row.
    const draftUuid = await setClimb(wall, holdIds, OWNER, true);
    expect(await statsRowCount(draftUuid)).toBe(1);

    await deleteClimb(OWNER, draftUuid);

    expect(await statsTombstones(draftUuid)).toEqual([
      { table_name: 'board_climb_stats', record_id: `spray:${draftUuid}:${ANGLE}`, user_id: null },
    ]);
  });

  it("keeps a published climb's stats tombstone NULL-scoped", async () => {
    const { wall, holdIds } = await createPublishedWall();
    const publishedUuid = await setClimb(wall, holdIds);
    expect(await statsRowCount(publishedUuid)).toBe(1);

    await deleteClimb(OWNER, publishedUuid);

    expect(await statsTombstones(publishedUuid)).toEqual([
      { table_name: 'board_climb_stats', record_id: `spray:${publishedUuid}:${ANGLE}`, user_id: null },
    ]);
  });

  it('deleteDraftClimb broadcasts a shared spray draft tombstone', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const draftUuid = await setClimb(wall, holdIds, OWNER, true);

    await climbMutations.deleteDraftClimb({}, { uuid: draftUuid, boardType: 'spray' }, ctxFor(OWNER));

    expect(await climbTombstones(draftUuid)).toEqual([
      { table_name: 'board_climbs', record_id: draftUuid, user_id: null },
    ]);
  });

  it('deleteDraftClimb on a catalogue-board draft scopes the tombstone the same way', async () => {
    const draftUuid = uuidv4();
    await insertCatalogueDraft(draftUuid, OWNER);

    await climbMutations.deleteDraftClimb({}, { uuid: draftUuid, boardType: 'kilter' }, ctxFor(OWNER));

    expect(await climbTombstones(draftUuid)).toEqual([
      { table_name: 'board_climbs', record_id: draftUuid, user_id: OWNER },
    ]);
  });

  it('syncDeletions hands every reader the shared spray draft deletion', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const draftUuid = await setClimb(wall, holdIds, OWNER, true);
    const publishedUuid = await setClimb(wall, holdIds);

    await deleteClimb(OWNER, draftUuid);
    await deleteClimb(OWNER, publishedUuid);

    expect(await pulledDeletionIds(OWNER)).toEqual(
      expect.arrayContaining([
        draftUuid,
        `spray:${draftUuid}:${ANGLE}`,
        publishedUuid,
        `spray:${publishedUuid}:${ANGLE}`,
      ]),
    );
    // The published climb's tombstones still reach everybody (see the
    // unscoped-tombstone test above); only the draft's are withheld, the stats
    // one included (its record_id is '<board>:<uuid>:<angle>').
    const strangerPulled = await pulledDeletionIds(STRANGER);
    expect(strangerPulled).toEqual(expect.arrayContaining([publishedUuid, `spray:${publishedUuid}:${ANGLE}`]));
    expect(strangerPulled).toEqual(expect.arrayContaining([draftUuid, `spray:${draftUuid}:${ANGLE}`]));
  });

  it('keeps an ownerless draft (an Aurora import) NULL-scoped', async () => {
    const draftUuid = uuidv4();
    await insertCatalogueDraft(draftUuid, null);

    await db.execute(sql`DELETE FROM board_climbs WHERE uuid = ${draftUuid}`);

    expect(await climbTombstones(draftUuid)).toEqual([
      { table_name: 'board_climbs', record_id: draftUuid, user_id: null },
    ]);
  });

  it('migration 0283 retains catalogue draft scoping and pinned search paths', async () => {
    const migration = readFileSync(
      new URL('../../../db/drizzle/0285_shared_spray_drafts.sql', import.meta.url),
      'utf8',
    );
    for (const statement of migration.split('--> statement-breakpoint')) {
      await db.execute(sql.raw(statement));
    }

    const functionRows = (await db.execute(sql`
      SELECT proname, proconfig FROM pg_proc
      WHERE proname IN ('log_deletion_board_climbs', 'log_deletion_board_climb_stats')
      ORDER BY proname
    `)) as unknown as Array<{ proname: string; proconfig: string[] | null }>;
    // CREATE OR REPLACE FUNCTION clears the 0210 pin; the migration must restore it.
    expect(
      functionRows.map(({ proname, proconfig }) => ({
        proname,
        config: proconfig?.map((setting) => setting.replace(/\s+/g, '')),
      })),
    ).toEqual([
      { proname: 'log_deletion_board_climb_stats', config: ['search_path=public,pg_catalog'] },
      { proname: 'log_deletion_board_climbs', config: ['search_path=public,pg_catalog'] },
    ]);

    const draftUuid = uuidv4();
    await insertCatalogueDraft(draftUuid, OWNER);
    await db.execute(sql`
      INSERT INTO board_climb_stats (board_type, climb_uuid, angle, ascensionist_count)
      VALUES ('kilter', ${draftUuid}, 40, 0)
    `);
    await db.execute(sql`DELETE FROM board_climb_stats WHERE climb_uuid = ${draftUuid}`);
    await db.execute(sql`DELETE FROM board_climbs WHERE uuid = ${draftUuid}`);
    expect(await climbTombstones(draftUuid)).toEqual([
      { table_name: 'board_climbs', record_id: draftUuid, user_id: OWNER },
    ]);
    expect(await statsTombstones(draftUuid)).toEqual([
      { table_name: 'board_climb_stats', record_id: `kilter:${draftUuid}:40`, user_id: OWNER },
    ]);
  });
});

/**
 * Review of #6196: a favourite, playlist entry, comment or vote written after
 * the delete's sweep used to land on a climb that no longer exists. Each writer
 * now holds a spray climb `FOR KEY SHARE` in its insert transaction.
 */
describe('references written after or during the delete', () => {
  /** A spray playlist owned by `owner`, through SQL: createPlaylist is not under test. */
  async function createSprayPlaylist(wall: CreatedWall, owner = CLIMBER): Promise<string> {
    const playlistUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO playlists (uuid, board_type, layout_id, name, created_at, updated_at)
      VALUES (${playlistUuid}, 'spray', ${wall.layoutId}, 'Projects', now(), now())
    `);
    await db.execute(sql`
      INSERT INTO playlist_ownership (playlist_id, user_id, role, created_at)
      SELECT id, ${owner}, 'owner', now() FROM playlists WHERE uuid = ${playlistUuid}
    `);
    return playlistUuid;
  }

  const addFavorite = (userId: string, climbUuid: string, boardName: string | null = 'spray') =>
    favoriteMutations.addFavorite({}, { input: { climbUuid, boardName, angle: ANGLE } }, ctxFor(userId));
  const toggleFavorite = (userId: string, climbUuid: string) =>
    favoriteMutations.toggleFavorite({}, { input: { climbUuid, boardName: 'spray', angle: ANGLE } }, ctxFor(userId));
  const addToPlaylist = (userId: string, playlistId: string, climbUuid: string) =>
    playlistMutations.addClimbToPlaylist({}, { input: { playlistId, climbUuid, angle: ANGLE } }, ctxFor(userId));
  const addComment = (userId: string, climbUuid: string) =>
    socialCommentMutations.addComment(
      {},
      { input: { entityType: 'climb', entityId: climbUuid, body: 'Sick line' } },
      ctxFor(userId),
    );
  const vote = (userId: string, climbUuid: string) =>
    socialVoteMutations.vote({}, { input: { entityType: 'climb', entityId: climbUuid, value: 1 } }, ctxFor(userId));

  const favoritesOn = (climbUuid: string) =>
    count(sql`SELECT count(*)::int AS n FROM user_favorites WHERE climb_uuid = ${climbUuid}`);
  const playlistEntriesOn = (climbUuid: string) =>
    count(sql`SELECT count(*)::int AS n FROM playlist_climbs WHERE climb_uuid = ${climbUuid}`);
  const commentsOn = (climbUuid: string) =>
    count(sql`SELECT count(*)::int AS n FROM comments WHERE entity_id = ${climbUuid}`);
  const votesOn = (climbUuid: string) =>
    count(sql`SELECT count(*)::int AS n FROM votes WHERE entity_id = ${climbUuid}`);

  /**
   * Park `deleteClimb` after it has locked the climb and swept favourites,
   * playlist entries, comments and votes: this transaction holds the
   * popularity row the delete removes after all of those.
   */
  async function parkDeleteAfterSweep(climbUuid: string) {
    await db.execute(sql`
      INSERT INTO board_climb_popularity (board_type, climb_uuid, angle, total_ascensionist_count)
      VALUES ('spray', ${climbUuid}, ${ANGLE}, 0)
    `);
    const holding = deferred();
    const release = deferred();
    const holder = db.transaction(async (tx) => {
      await tx.execute(sql`SELECT climb_uuid FROM board_climb_popularity WHERE climb_uuid = ${climbUuid} FOR UPDATE`);
      holding.resolve();
      await release.promise;
    });
    await holding.promise;
    const deletion = outcomeOf(deleteClimb(OWNER, climbUuid));
    expect(await waitForLockWaiters(1)).toBe(true);
    return {
      deletion,
      finish: async () => {
        release.resolve();
        await holder;
      },
    };
  }

  describe('after the delete committed (an offline write draining late)', () => {
    it('refuses a favourite with CLIMB_NOT_FOUND, by board name or by toggle', async () => {
      const { wall, holdIds } = await createPublishedWall();
      const climbUuid = await setClimb(wall, holdIds);
      await deleteClimb(OWNER, climbUuid);

      expect(await outcomeOf(addFavorite(CLIMBER, climbUuid))).toMatchObject({ ok: false, code: 'CLIMB_NOT_FOUND' });
      expect(await outcomeOf(toggleFavorite(CLIMBER, climbUuid))).toMatchObject({
        ok: false,
        code: 'CLIMB_NOT_FOUND',
      });
      expect(await favoritesOn(climbUuid)).toBe(0);
    });

    it('refuses a spray playlist add with CLIMB_NOT_FOUND', async () => {
      const { wall, holdIds } = await createPublishedWall();
      const climbUuid = await setClimb(wall, holdIds);
      const playlistUuid = await createSprayPlaylist(wall);
      await deleteClimb(OWNER, climbUuid);

      expect(await outcomeOf(addToPlaylist(CLIMBER, playlistUuid, climbUuid))).toMatchObject({
        ok: false,
        code: 'CLIMB_NOT_FOUND',
      });
      expect(await playlistEntriesOn(climbUuid)).toBe(0);
    });

    it('keeps catalogue favourites fail-open for a uuid the database does not hold', async () => {
      const unknownUuid = uuidv4();
      await expect(addFavorite(CLIMBER, unknownUuid, 'kilter')).resolves.toBe(true);
      expect(await favoritesOn(unknownUuid)).toBe(1);
    });
  });

  describe('delete first: the reference waits for the delete, then is refused', () => {
    it('a favourite', async () => {
      const { wall, holdIds } = await createPublishedWall();
      const climbUuid = await setClimb(wall, holdIds);
      const { deletion, finish } = await parkDeleteAfterSweep(climbUuid);

      const favorite = outcomeOf(addFavorite(CLIMBER, climbUuid));
      const favoriteState = await parkedOrSettled(favorite, 2);
      await finish();

      expect(await deletion).toEqual({ ok: true });
      expect(await favorite).toMatchObject({ ok: false, code: 'CLIMB_NOT_FOUND' });
      expect(favoriteState).toBe('parked');
      expect(await favoritesOn(climbUuid)).toBe(0);
    });

    it('a playlist add', async () => {
      const { wall, holdIds } = await createPublishedWall();
      const climbUuid = await setClimb(wall, holdIds);
      const playlistUuid = await createSprayPlaylist(wall);
      const { deletion, finish } = await parkDeleteAfterSweep(climbUuid);

      const add = outcomeOf(addToPlaylist(CLIMBER, playlistUuid, climbUuid));
      const addState = await parkedOrSettled(add, 2);
      await finish();

      expect(await deletion).toEqual({ ok: true });
      expect(await add).toMatchObject({ ok: false, code: 'CLIMB_NOT_FOUND' });
      expect(addState).toBe('parked');
      expect(await playlistEntriesOn(climbUuid)).toBe(0);
    });

    it('a comment', async () => {
      const { wall, holdIds } = await createPublishedWall();
      const climbUuid = await setClimb(wall, holdIds);
      const { deletion, finish } = await parkDeleteAfterSweep(climbUuid);

      const comment = outcomeOf(addComment(CLIMBER, climbUuid));
      const commentState = await parkedOrSettled(comment, 2);
      await finish();

      expect(await deletion).toEqual({ ok: true });
      expect(await comment).toMatchObject({ ok: false, code: 'CLIMB_NOT_FOUND' });
      expect(commentState).toBe('parked');
      expect(await commentsOn(climbUuid)).toBe(0);
    });

    it('a vote', async () => {
      const { wall, holdIds } = await createPublishedWall();
      const climbUuid = await setClimb(wall, holdIds);
      const { deletion, finish } = await parkDeleteAfterSweep(climbUuid);

      const cast = outcomeOf(vote(CLIMBER, climbUuid));
      const castState = await parkedOrSettled(cast, 2);
      await finish();

      expect(await deletion).toEqual({ ok: true });
      expect(await cast).toMatchObject({ ok: false, code: 'CLIMB_NOT_FOUND' });
      expect(castState).toBe('parked');
      expect(await votesOn(climbUuid)).toBe(0);
    });
  });

  it('playlist add first: the delete waits for it to commit, then sweeps the new entry', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const climbUuid = await setClimb(wall, holdIds);
    const playlistUuid = await createSprayPlaylist(wall);

    // Park the add after its insert: it bumps the playlist's updated_at, and
    // this transaction holds the playlist row.
    const holding = deferred();
    const release = deferred();
    const holder = db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM playlists WHERE uuid = ${playlistUuid} FOR UPDATE`);
      holding.resolve();
      await release.promise;
    });
    await holding.promise;
    const add = outcomeOf(addToPlaylist(CLIMBER, playlistUuid, climbUuid));
    expect(await waitForLockWaiters(1)).toBe(true);

    const deletion = outcomeOf(deleteClimb(OWNER, climbUuid));
    // With the add's climb lock in place the delete blocks on it. Without it the
    // delete sweeps before the add commits, and the entry is left behind.
    const deleteState = await parkedOrSettled(deletion, 2);
    release.resolve();
    await holder;

    expect(await add).toEqual({ ok: true });
    expect(await deletion).toEqual({ ok: true });
    expect(deleteState).toBe('parked');
    expect(await climbExists(climbUuid)).toBe(false);
    expect(await playlistEntriesOn(climbUuid)).toBe(0);
  });
});

describe('offline climb mutation receipts', () => {
  it('keeps every publish read on the receipt transaction connection', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const uuid = await setClimb(wall, holdIds, STRANGER, true);
    await db.execute(sql`DELETE FROM board_climb_stats WHERE climb_uuid = ${uuid}`);
    // The held receipt transaction already owns a pool connection. Escaping to
    // the global pool can deadlock when concurrent reconnects occupy the rest.
    const globalSelect = vi.spyOn(db, 'select').mockImplementation(() => {
      throw new Error('Receipt-backed edit escaped its transaction connection');
    });
    // Revalidation is the first post-commit effect. Profile reads after commit
    // are free to use the global pool again.
    vi.mocked(notifyClimbRevalidated).mockImplementationOnce(async () => {
      globalSelect.mockRestore();
    });
    try {
      await expect(
        climbMutations.updateClimb(
          {},
          {
            input: {
              uuid,
              boardType: 'spray',
              clientMutationId: uuidv4(),
              isDraft: false,
              userGrade: '6b/V4',
            },
          },
          ctxFor(STRANGER),
        ),
      ).resolves.toMatchObject({ uuid, isDraft: false });
    } finally {
      globalSelect.mockRestore();
    }
  });

  it('keeps only the reserved identity when its account is erased', async () => {
    const userId = `receipt-owner-${uuidv4()}`;
    await insertUser(userId);
    const operationKey = `create:${uuidv4()}`;
    await db.execute(sql`INSERT INTO climb_mutation_receipts (operation_key, climb_uuid, board_type, user_id)
      VALUES (${operationKey}, ${uuidv4()}, 'spray', ${userId})`);
    await db.execute(sql`DELETE FROM users WHERE id = ${userId}`);
    expect(
      await count(sql`SELECT count(*)::int AS n FROM climb_mutation_receipts
      WHERE operation_key = ${operationKey} AND user_id IS NULL`),
    ).toBe(1);
  });

  it('rolls back the operation receipt when the edit is rejected', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const uuid = await setClimb(wall, holdIds, OWNER, true);
    const input = { uuid, boardType: 'spray', clientMutationId: uuidv4() };
    await expect(
      climbMutations.updateClimb({}, { input: { ...input, frames: 'p999999999r1' } }, ctxFor(OWNER)),
    ).rejects.toThrow();
    expect(
      await count(sql`SELECT count(*)::int AS n FROM climb_mutation_receipts
      WHERE operation_key = ${`update:${input.clientMutationId}`}`),
    ).toBe(0);
    await expect(
      climbMutations.updateClimb({}, { input: { ...input, name: 'Valid edit' } }, ctxFor(OWNER)),
    ).resolves.toMatchObject({ uuid });
  });

  it('reserves a deleted create UUID after its sync tombstone has been pruned', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const input = {
      uuid: uuidv4().replace(/-/g, '').toUpperCase(),
      boardType: 'spray',
      layoutId: wall.layoutId,
      sprayWallUuid: wall.uuid,
      name: 'Offline draft',
      isDraft: true,
      angle: ANGLE,
      frames: holdIds.map((holdId, index) => `p${holdId}r${[1, 2, 3][index] ?? 2}`).join(''),
    };
    await climbMutations.saveClimb({}, { input }, ctxFor(OWNER));
    await climbMutations.updateClimb(
      {},
      { input: { uuid: input.uuid, boardType: 'spray', name: 'Later edit' } },
      ctxFor(OWNER),
    );
    expect(await climbMutations.saveClimb({}, { input }, ctxFor(OWNER))).toMatchObject({
      uuid: input.uuid,
      replayed: true,
    });
    expect(
      await count(sql`SELECT count(*)::int AS n FROM board_climbs WHERE uuid = ${input.uuid} AND name = 'Later edit'`),
    ).toBe(1);
    await climbMutations.deleteDraftClimb({}, { uuid: input.uuid, boardType: 'spray' }, ctxFor(OWNER));
    await db.execute(sql`DELETE FROM sync_deletions WHERE record_id = ${input.uuid}`);
    await expect(climbMutations.saveClimb({}, { input }, ctxFor(OWNER))).rejects.toMatchObject({
      extensions: { code: 'CLIMB_NOT_FOUND' },
    });
    expect(await climbExists(input.uuid)).toBe(false);
  });

  it('acknowledges a publish replay after expiry and preserves a later edit', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const uuid = await setClimb(wall, holdIds, OWNER, true);
    const input = { uuid, boardType: 'spray', clientMutationId: uuidv4(), isDraft: false, name: 'Published offline' };
    const first = await climbMutations.updateClimb({}, { input }, ctxFor(OWNER));
    await climbMutations.updateClimb({}, { input: { uuid, boardType: 'spray', name: 'Newer edit' } }, ctxFor(OWNER));
    await db.execute(sql`UPDATE board_climbs SET published_at = now() - interval '25 hours' WHERE uuid = ${uuid}`);
    expect(await climbMutations.updateClimb({}, { input }, ctxFor(OWNER))).toEqual(first);
    expect(
      await count(sql`SELECT count(*)::int AS n FROM board_climbs WHERE uuid = ${uuid} AND name = 'Newer edit'`),
    ).toBe(1);
    await expect(
      climbMutations.updateClimb({}, { input: { ...input, clientMutationId: uuidv4() } }, ctxFor(OWNER)),
    ).rejects.toMatchObject({ extensions: { code: 'CLIMB_EDIT_WINDOW_EXPIRED' } });
  });

  it('serializes concurrent retries and acknowledges an archived wall without editing it', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const uuid = await setClimb(wall, holdIds, OWNER, true);
    const input = { uuid, boardType: 'spray', clientMutationId: uuidv4(), name: 'One edit' };
    const results = await Promise.all([
      climbMutations.updateClimb({}, { input }, ctxFor(OWNER)),
      climbMutations.updateClimb({}, { input }, ctxFor(OWNER)),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(
      await count(
        sql`SELECT count(*)::int AS n FROM climb_mutation_receipts WHERE operation_key = ${`update:${input.clientMutationId}`}`,
      ),
    ).toBe(1);
    await db.execute(sql`UPDATE spray_walls SET archived_at = now() WHERE board_uuid = ${wall.uuid}`);
    expect(await climbMutations.updateClimb({}, { input }, ctxFor(OWNER))).toEqual(results[0]);
  });

  it('does not let a receipt bypass ownership or revoked wall access', async () => {
    const { wall, holdIds } = await createPublishedWall();
    const uuid = await setClimb(wall, holdIds, STRANGER, true);
    const input = { uuid, boardType: 'spray', clientMutationId: uuidv4(), name: 'My draft' };
    await climbMutations.updateClimb({}, { input }, ctxFor(STRANGER));
    await expect(climbMutations.updateClimb({}, { input }, ctxFor(OWNER))).rejects.toMatchObject({
      extensions: { code: 'CLIMB_ID_CONFLICT' },
    });
    await db.execute(sql`UPDATE user_boards SET is_public = false, is_unlisted = false WHERE uuid = ${wall.uuid}`);
    await expect(climbMutations.updateClimb({}, { input }, ctxFor(STRANGER))).rejects.toMatchObject({
      extensions: { code: 'CLIMB_NOT_FOUND' },
    });
  });
});

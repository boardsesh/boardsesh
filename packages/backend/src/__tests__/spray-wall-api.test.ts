import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { createRequire } from 'node:module';
import { v4 as uuidv4 } from 'uuid';
import { and, eq, sql } from 'drizzle-orm';
import type * as GraphQLModule from 'graphql';
import {
  boardModerationEvents,
  boardClimbs,
  boardClimbHolds,
  esp32Controllers,
  feedItems,
  communityRoles,
  gyms,
  gymMembers,
  resourcePrivacy,
  syncDeletions,
  userBoards,
  sprayWallHolds,
  sprayWallVersions,
  sprayWalls,
} from '@boardsesh/db/schema';
import type { ClimbSearchInput, ConnectionContext } from '@boardsesh/shared-schema';
import { SPRAY_WALL_WRITE_LOCK_NAMESPACE } from '@boardsesh/shared-schema';
import { createBarrier, handleLater } from './helpers/concurrency';

/**
 * The spray wall API end to end, against the real database.
 *
 * The happy path the issue asks for is one test: create → upload → version →
 * upsert 3 holds → publish → `sprayWallRenderData` comes back with a presigned
 * photo URL, the homography and the three alive holds. Everything around it is
 * one of the two things that could actually hurt someone:
 *
 *  - **Visibility.** A private wall is a photograph of somebody's home. A second
 *    user must not be able to read one, must be able to read an unlisted one by
 *    uuid, and must not be able to edit any wall they do not own — a gym
 *    `editor` included (epic decision 2026-09-14: ownership grants editing, with
 *    no gym-editor extension).
 *  - **Climb writes.** `saveClimb` on a wall needs a grade to publish, writes the
 *    fingerprint and the stats seed itself, refuses a hold that is not on the
 *    wall, and announces to the feed only for a public wall.
 *
 * Storage is the only stub: there is no R2 in CI, so `presignGetObject` and
 * `getS3ObjectMetadata` are scripted and everything else is real rows.
 */

const { presignedUrls, storedPhotoMetadata, publishedEvents, publicBucketObjects, deletedPublicKeys } = vi.hoisted(
  () => ({
    presignedUrls: [] as string[],
    storedPhotoMetadata: new Map<string, { width: string; height: string }>(),
    publishedEvents: [] as Array<{ type: string; metadata?: Record<string, unknown> }>,
    // The `media` bucket, as far as these tests are concerned: public key ->
    // the private key it was copied from.
    publicBucketObjects: new Map<string, string>(),
    deletedPublicKeys: [] as string[],
  }),
);

vi.mock('../storage/s3', () => ({
  isS3Configured: vi.fn(() => true),
  presignGetObject: vi.fn(async (_bucket: string, key: string) => {
    const url = `https://private.example/${key}?X-Amz-Signature=stub`;
    presignedUrls.push(url);
    return { url, expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString() };
  }),
  getS3ObjectMetadata: vi.fn(async (_bucket: string, key: string) => {
    const metadata = storedPhotoMetadata.get(key);
    return metadata ? { contentType: 'image/jpeg', contentLength: 1024, lastModified: new Date(), metadata } : null;
  }),
  // The full-resolution existence check (#5911). Same object set; the real one
  // differs only in throwing on an outage instead of answering null.
  getS3ObjectMetadataStrict: vi.fn(async (_bucket: string, key: string) => {
    const metadata = storedPhotoMetadata.get(key);
    return metadata ? { contentType: 'image/jpeg', contentLength: 1024, lastModified: new Date(), metadata } : null;
  }),
  uploadToS3: vi.fn(async (_bucket: string, _body: Buffer, key: string) => ({ key })),
  // The public-promotion path (SW-14). `storedPhotoMetadata` is the set of
  // objects that exist in the private bucket, so a copy of a key nothing
  // uploaded answers null exactly like the real one does.
  copyObjectBetweenBuckets: vi.fn(
    async (_source: string, sourceKey: string, _destination: string, destinationKey: string) => {
      if (!storedPhotoMetadata.has(sourceKey)) {
        return null;
      }
      publicBucketObjects.set(destinationKey, sourceKey);
      return { key: destinationKey };
    },
  ),
  deleteFromS3: vi.fn(async (_bucket: string, key: string) => {
    publicBucketObjects.delete(key);
    deletedPublicKeys.push(key);
  }),
  getPublicUrl: vi.fn((_bucket: string, key: string) => `https://media.example/${key}`),
}));

vi.mock('../events', () => ({
  publishSocialEvent: vi.fn(async (event: { type: string; metadata?: Record<string, unknown> }) => {
    publishedEvents.push(event);
  }),
}));

// A pass-through spy: the debounced recompute still runs, and a test can see
// that a grade approval queued the live `climbStatsUpdated` publish (#5971).
vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../graphql/resolvers/ticks/debounced-climb-stats-publisher')>();
  return { ...actual, queueClimbStatsRecompute: vi.fn(actual.queueClimbStatsRecompute) };
});

vi.mock('../lib/web-revalidate', () => ({
  notifyClimbRevalidated: vi.fn(async () => undefined),
}));

vi.mock('../utils/rate-limiter', () => ({
  checkRateLimit: vi.fn(),
  resetAllRateLimits: vi.fn(),
}));

vi.mock('../utils/redis-rate-limiter', () => ({
  checkRateLimitRedis: vi.fn().mockResolvedValue(undefined),
}));

const { db } = await import('../db/client');
const { sprayWallQueries, sprayWallMutations, updateSprayResourcePrivacy } =
  await import('../graphql/resolvers/board/spray-walls');
const { climbMutations } = await import('../graphql/resolvers/climbs/mutations');
const { sprayWallFullPhotoKey, sprayWallPhotoKey } = await import('../handlers/spray-wall-photos');
const { climbQueries } = await import('../graphql/resolvers/climbs/queries');
const { socialBoardQueries, socialBoardMutations } = await import('../graphql/resolvers/social/boards');
const { newClimbSubscriptionResolvers } = await import('../graphql/resolvers/social/new-climb-subscriptions');
const { syncQueries } = await import('../graphql/resolvers/sync/queries');
const { setterFollowQueries } = await import('../graphql/resolvers/social/setter-follows');
const { socialFeedQueries } = await import('../graphql/resolvers/social/feed');
const { activityFeedQueries } = await import('../graphql/resolvers/social/activity-feed');
const { sessionFeedQueries } = await import('../graphql/resolvers/social/session-feed');
const { smartPlaylist } = await import('../graphql/resolvers/playlists/queries/smart-playlists');
const { tickMutations } = await import('../graphql/resolvers/ticks/mutations');
const { queueClimbStatsRecompute, resetClimbStatsPublisherForTests } =
  await import('../graphql/resolvers/ticks/debounced-climb-stats-publisher');
const { generateSessionSummary } = await import('../graphql/resolvers/sessions/session-summary');
const { favoriteClimbsQuery } = await import('../graphql/resolvers/favorites/favorite-climbs-query');
const { playlistQueries } = await import('../graphql/resolvers/playlists/queries');
const { climbStatsSubscriptions } = await import('../graphql/resolvers/ticks/climb-stats-subscriptions');
const { socialProposalQueries } = await import('../graphql/resolvers/social/proposals/queries');
const { socialProposalMutations } = await import('../graphql/resolvers/social/proposals/mutations');
const { MAX_HOLDS_PER_WALL, MAX_SPRAY_WALLS_PER_USER, MAX_VERSIONS_PER_WALL } = await import('@boardsesh/board-config');
const { recomputeClimbStatsBulk } = await import('@boardsesh/db/queries');
const { lockWallForWrite, resetSprayFullPhotoPresenceCache } = await import('../graphql/resolvers/board/spray-walls');
const { betaLinkQueries } = await import('../graphql/resolvers/beta-videos/queries');
const { resetControllerOwnerChecksForTests } = await import('../graphql/resolvers/climbs/spray-read-access');
const { tickQueries } = await import('../graphql/resolvers/ticks/queries');

/** The synced-catalogue owner; a wall it owns is one gym authority may delete. */
const SYSTEM_BOARD_OWNER_ID = '00000000-0000-0000-0000-000000000000';
const OWNER = 'sw-owner';
const STRANGER = 'sw-stranger';
const GYM_EDITOR = 'sw-gym-editor';
/** A fourth account with no tie to the wall or its gym — the public, in one id. */
const OUTSIDER = 'sw-outsider';
const ALL_USERS = [OWNER, STRANGER, GYM_EDITOR, OUTSIDER];

/** A square-ish quad standing in for the four wall corners in a photo. */
const ANCHORS: [number, number][] = [
  [100, 80],
  [900, 120],
  [880, 700],
  [120, 660],
];

const ctxFor = (userId: string | null): ConnectionContext =>
  ({
    connectionId: `conn-${userId ?? 'anon'}`,
    isAuthenticated: userId != null,
    userId: userId ?? null,
  }) as unknown as ConnectionContext;

const insertUser = (id: string) =>
  db.execute(sql`
    INSERT INTO "users" (id, email, name, created_at, updated_at)
    VALUES (${id}, ${id + '@test.com'}, ${'User ' + id}, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);

/**
 * Stand in for POST /api/spray-wall-photos: register the object metadata the
 * handler would have written, so `createSprayWallVersion` can read the
 * dimensions off "storage" the way it does in production.
 */
function registerUploadedPhoto(wallUuid: string, size = { width: 1200, height: 900 }): string {
  const photoId = uuidv4();
  storedPhotoMetadata.set(sprayWallPhotoKey(wallUuid, photoId), {
    width: String(size.width),
    height: String(size.height),
  });
  return photoId;
}

type CreatedWall = { uuid: string; layoutId: number; sizeId: number };

async function createWall(
  owner: string,
  overrides: Record<string, unknown> = {},
): Promise<CreatedWall & { holdCount: number }> {
  const wall = (await sprayWallMutations.createSprayWall(
    {},
    { input: { name: `Wall ${uuidv4().slice(0, 6)}`, angle: 40, ...overrides } },
    ctxFor(owner),
  )) as CreatedWall & { holdCount: number };
  return wall;
}

/** The whole owner-side flow: wall, photo, draft version, three holds, publish. */
async function createPublishedWall(
  owner: string,
  overrides: Record<string, unknown> = {},
): Promise<{ wall: CreatedWall; versionId: string; holdIds: number[] }> {
  const wall = await createWall(owner, overrides);
  const photoId = registerUploadedPhoto(wall.uuid);

  const version = (await sprayWallMutations.createSprayWallVersion(
    {},
    { input: { wallUuid: wall.uuid, photoId, anchors: ANCHORS } },
    ctxFor(owner),
  )) as { id: string; number: number };

  const holds = (await sprayWallMutations.upsertSprayWallHolds(
    {},
    {
      input: {
        wallUuid: wall.uuid,
        versionId: version.id,
        // Every hold sits STRICTLY inside the 800x620 canonical frame the ANCHORS
        // above define. That is not cosmetic: `populateDenormalizedColumns` step 3
        // compares the climb's edge box against the size row's with strict
        // inequalities, so a hold ON the frame edge makes the derivation match
        // nothing — and the `compatible_size_ids` re-assertion this file pins would
        // become untestable, passing whether or not the resolver does it.
        holds: [
          { cx: 100, cy: 120, r: 24 },
          { cx: 300, cy: 400, r: 30, source: 'AUTO', confidence: 0.81 },
          { cx: 520, cy: 560, r: 18, outline: [1, 0, 0, 1, -1, 0, 0, -1] },
        ],
      },
    },
    ctxFor(owner),
  )) as Array<{ id: number }>;

  await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: version.id } }, ctxFor(owner));

  return { wall, versionId: version.id, holdIds: holds.map((hold) => hold.id) };
}

/**
 * An abandoned draft, built by hand.
 *
 * The API enforces ONE open draft per wall, so this state is no longer reachable
 * through it — but the landed-version bound in `aliveHolds` and the recompute is
 * what makes an abandoned draft harmless, and that bound has to stay tested: a row
 * like this can predate the one-draft rule, and SW-12 may reopen multi-draft work.
 */
async function abandonedDraftRow(layoutId: number, versionNumber: number): Promise<string> {
  // On the published photo, so it is a hold-edit draft: a new-photo draft on a
  // live wall is the retired in-place reset and can no longer be published.
  const [row] = (await db.execute(sql`
    INSERT INTO spray_wall_versions (wall_id, version_number, status, photo_key, photo_width, photo_height,
                                     anchors, homography, created_at, updated_at)
    SELECT w.id, ${versionNumber}, 'draft', v.photo_key, v.photo_width, v.photo_height, v.anchors, v.homography,
           now(), now()
    FROM spray_walls w JOIN spray_wall_versions v ON v.id = w.current_version_id
    WHERE w.layout_id = ${layoutId}
    RETURNING id
  `)) as unknown as Array<{ id: string }>;
  return String(row.id);
}

/**
 * A hold-edit draft on the published photo: the only draft a published wall
 * takes now that a new photo on a live wall is refused (`SPRAY_WALL_RESET_RETIRED`).
 */
async function openHoldEditDraft(
  wallUuid: string,
  publishedVersionId: string,
  owner = OWNER,
): Promise<{ id: string; number: number }> {
  return (await sprayWallMutations.createSprayWallVersion(
    {},
    { input: { wallUuid, sourceVersionId: publishedVersionId } },
    ctxFor(owner),
  )) as { id: string; number: number };
}

/** A published climb on a wall, for the read-gate tests. */
async function wallWithAClimb(overrides: Record<string, unknown> = {}) {
  const { wall, holdIds } = await createPublishedWall(OWNER, overrides);
  const saved = (await climbMutations.saveClimb(
    {},
    {
      input: {
        boardType: 'spray',
        layoutId: wall.layoutId,
        name: 'Secret garage problem',
        isDraft: false,
        frames: framesFor(holdIds),
        angle: 40,
        userGrade: '6b/V4',
      },
    },
    ctxFor(OWNER),
  )) as { uuid: string };
  return { wall, holdIds, climbUuid: saved.uuid };
}

/** `frames` for a spray climb: start, hand, finish on the given holds. */
function framesFor(holdIds: number[]): string {
  const roles = [1, 2, 3];
  return holdIds.map((holdId, index) => `p${holdId}r${roles[index] ?? 2}`).join('');
}

beforeEach(async () => {
  await resetClimbStatsPublisherForTests();
  // `spray_walls` cascades from `user_boards`, which cascades from `users`; the
  // catalogue rows a wall writes are keyed on a sequence that never rolls back,
  // so they are cleared explicitly rather than left to accumulate.
  await db.execute(sql`
    TRUNCATE TABLE "spray_walls", "user_boards", "gym_members", "gyms", "community_roles",
                   "board_climbs", "board_climb_holds", "board_climb_stats",
                   "board_layouts", "board_product_sizes", "board_product_sizes_layouts_sets",
                   "board_holes", "board_placements", "board_difficulty_grades",
                   -- The tick-feed tests below write these; a tick or a follow
                   -- surviving into the next test makes a feed assertion pass or
                   -- fail for the wrong reason.
                   "boardsesh_ticks", "user_follows",
                   -- The favourite and playlist tests write these.
                   "user_favorites", "playlists",
                   -- The stats-history and grade-model readers below write these.
                   "board_climb_stats_history",
                   -- The activity-feed gate below writes fan-out rows by hand.
                   "feed_items",
                   -- The beta-link gate test writes one.
                   "board_beta_links"
    RESTART IDENTITY CASCADE
  `);
  // `spray_wall_catalog_id_seq` and `spray_hold_catalog_id_seq` are STANDALONE
  // sequences, not identity columns, so `TRUNCATE … RESTART IDENTITY` above does
  // not touch them — they keep climbing across runs, and a worker database reused
  // from an earlier run starts somewhere in the hundreds or thousands. Several
  // assertions here compare ids and counts that only hold from a known start, so
  // without this the suite passes on a fresh DB and fails on a reused one.
  await db.execute(sql`ALTER SEQUENCE spray_wall_catalog_id_seq RESTART WITH 1`);
  await db.execute(sql`ALTER SEQUENCE spray_hold_catalog_id_seq RESTART WITH 1`);

  await Promise.all(ALL_USERS.map(insertUser));

  // The grade scale migration 0227 seeds. `board_difficulty_grades` is in the
  // harness's per-file TRUNCATE list, so the rows have to come back per test.
  await db.execute(sql`
    INSERT INTO board_difficulty_grades (board_type, difficulty, boulder_name, route_name, is_listed)
    VALUES ('spray', 10, '4a/V0', '5b/5.9', true),
           ('spray', 18, '6b/V4', '7a/5.11d', true),
           -- The grade-EDIT tests move a climb off 6b/V4, so the scale needs
           -- somewhere to move it TO. Transcribed from migration 0227 like the rest.
           ('spray', 22, '7a/V6', '7c/5.12d', true)
    ON CONFLICT (board_type, difficulty) DO NOTHING
  `);

  presignedUrls.length = 0;
  publishedEvents.length = 0;
  storedPhotoMetadata.clear();
  publicBucketObjects.clear();
  deletedPublicKeys.length = 0;

  // `clearAllMocks` resets call history but NOT a `mockReturnValueOnce` queue, so the
  // unconfigured-bucket test two describes down would otherwise hand its leftover
  // `false` to whichever test ran next — and every later wall creation would fail
  // with "photos are not configured". Reset the queue, then restore the default.
  const storage = await import('../storage/s3');
  vi.mocked(storage.isS3Configured).mockReset();
  vi.mocked(storage.isS3Configured).mockReturnValue(true);
});

afterEach(async () => {
  await resetClimbStatsPublisherForTests();
  vi.clearAllMocks();
});

describe('the spray wall lifecycle', () => {
  it('goes create → upload → version → 3 holds → publish → render data', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);
    expect(holdIds).toHaveLength(3);

    const renderData = (await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
      versionNumber: number;
      boardWidth: number;
      boardHeight: number;
      photo: { url: string; thumbUrl: string | null; expiresAt: string };
      homography: number[];
      holds: Array<{ id: number; installedVersion: number; removedVersion: number | null }>;
    } | null;

    expect(renderData).not.toBeNull();
    expect(renderData!.versionNumber).toBe(1);

    // A presigned URL, not a stored one: the photo is in the private bucket
    // precisely because there is no URL safe to persist.
    expect(renderData!.photo.url).toContain('X-Amz-Signature');
    expect(renderData!.photo.thumbUrl).toContain('@280.jpg');
    expect(Date.parse(renderData!.photo.expiresAt)).toBeGreaterThan(Date.now());

    // Nine floats, and NOT the identity: anchors were tapped, so a real
    // perspective transform was solved.
    expect(renderData!.homography).toHaveLength(9);
    expect(renderData!.homography).not.toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);

    // The canonical frame is the anchor quad's bounding rectangle — derived from
    // the photo, never entered by the owner.
    expect(renderData!.boardWidth).toBe(800);
    expect(renderData!.boardHeight).toBe(620);

    expect(renderData!.holds.map((hold) => hold.id).sort((a, b) => a - b)).toEqual([...holdIds].sort((a, b) => a - b));
    expect(renderData!.holds.every((hold) => hold.installedVersion === 1 && hold.removedVersion === null)).toBe(true);
  });

  it('writes the wall as an LED-less, fixed-angle, private, UNLISTED-catalogue board', async () => {
    const wall = await createWall(OWNER, { name: 'Garage wall' });

    const [board] = (await db.execute(sql`
      SELECT board_type, layout_id, size_id, set_ids, has_leds, is_angle_adjustable, is_public, angle, serial_number
      FROM user_boards WHERE uuid = ${wall.uuid}
    `)) as unknown as Array<Record<string, unknown>>;

    expect(board.board_type).toBe('spray');
    // ONE sequence value is BOTH the layout id and the size id.
    expect(Number(board.layout_id)).toBe(Number(board.size_id));
    expect(board.set_ids).toBe('1');
    // Never from the client: `scanFamilyForBoard('spray')` still answers 'aurora',
    // so a wall with has_leds = true would offer a Bluetooth scan for a wall with
    // no controller.
    expect(board.has_leds).toBe(false);
    expect(board.is_angle_adjustable).toBe(false);
    // A wall is somebody's home until they say otherwise; every other board type
    // defaults public.
    expect(board.is_public).toBe(false);
    expect(Number(board.angle)).toBe(40);
    expect(board.serial_number).toBeNull();

    // All three catalogue rows unlisted. That is the PRIMARY privacy defence, not
    // cosmetics: any reader of board_layouts / board_product_sizes that knows
    // nothing about spray has only is_listed to go on.
    const listedRows = (await db.execute(sql`
      SELECT 'layout' AS kind FROM board_layouts WHERE board_type = 'spray' AND is_listed IS NOT FALSE
      UNION ALL
      SELECT 'size' FROM board_product_sizes WHERE board_type = 'spray' AND is_listed IS NOT FALSE
      UNION ALL
      SELECT 'join' FROM board_product_sizes_layouts_sets WHERE board_type = 'spray' AND is_listed IS NOT FALSE
    `)) as unknown as Array<{ kind: string }>;
    expect(listedRows).toHaveLength(0);
  });

  it('ignores a client that tries to turn LEDs on', async () => {
    // The input schema has no `hasLeds` key at all, so zod strips it — this pins
    // that the strip is real rather than a comment.
    const wall = await createWall(OWNER, { hasLeds: true, isAngleAdjustable: true });
    const [board] = (await db.execute(sql`
      SELECT has_leds, is_angle_adjustable FROM user_boards WHERE uuid = ${wall.uuid}
    `)) as unknown as Array<{ has_leds: boolean; is_angle_adjustable: boolean }>;
    expect(board.has_leds).toBe(false);
    expect(board.is_angle_adjustable).toBe(false);
  });

  it('gives each new hold a board_holes + board_placements pair sharing its id', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);

    const placements = (await db.execute(sql`
      SELECT id, layout_id, hole_id, set_id FROM board_placements
      WHERE board_type = 'spray' ORDER BY id
    `)) as unknown as Array<{ id: number; layout_id: number; hole_id: number; set_id: number }>;

    expect(placements.map((row) => row.id)).toEqual([...holdIds].sort((a, b) => a - b));
    // The hole id IS the placement id: a climb's frames string (p<placementId>r…)
    // has to resolve to the row the wall editor drew, and a wall hold has no
    // separate hole to mount into.
    expect(placements.every((row) => row.hole_id === row.id)).toBe(true);
    expect(placements.every((row) => row.layout_id === wall.layoutId && row.set_id === 1)).toBe(true);
  });

  it('refuses to edit a version that is already published', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER);

    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId, holds: [{ cx: 10, cy: 10, r: 10 }] } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/already published/i);
  });

  it('refuses a second photo on a published wall and leaves the canonical frame alone', async () => {
    const { wall } = await createPublishedWall(OWNER);

    // A second photo taken from further back, at a different resolution: the
    // retired in-place reset. A reset is a clone now (`resetSprayWall`).
    const photoId = registerUploadedPhoto(wall.uuid, { width: 2000, height: 1500 });
    await expect(
      sprayWallMutations.createSprayWallVersion(
        {},
        {
          input: {
            wallUuid: wall.uuid,
            photoId,
            anchors: [
              [10, 10],
              [1990, 40],
              [1970, 1490],
              [30, 1460],
            ],
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_RESET_RETIRED' } });

    const [row] = (await db.execute(sql`
      SELECT reference_width, reference_height FROM spray_walls WHERE layout_id = ${wall.layoutId}
    `)) as unknown as Array<{ reference_width: number; reference_height: number }>;
    expect(row.reference_width).toBe(800);
    expect(row.reference_height).toBe(620);
  });

  it('refuses a version whose photo never landed', async () => {
    const wall = await createWall(OWNER);
    await expect(
      sprayWallMutations.createSprayWallVersion(
        {},
        { input: { wallUuid: wall.uuid, photoId: uuidv4() } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/could not be found/i);
  });

  it('deletes a wall softly, leaving the catalogue rows behind', async () => {
    const { wall } = await createPublishedWall(OWNER);
    expect(await sprayWallMutations.deleteSprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))).toBe(true);

    expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))).toBeNull();

    const [layout] = (await db.execute(sql`
      SELECT id FROM board_layouts WHERE board_type = 'spray' AND id = ${wall.layoutId}
    `)) as unknown as Array<{ id: number }>;
    expect(layout).toBeDefined();
  });
});

describe('who can see and who can edit a wall', () => {
  it('hides a private wall from a second user entirely', async () => {
    const { wall } = await createPublishedWall(OWNER);

    expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))).toBeNull();
    expect(await sprayWallQueries.sprayWallByLayout({}, { layoutId: wall.layoutId }, ctxFor(STRANGER))).toBeNull();
    expect(await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid }, ctxFor(STRANGER))).toBeNull();
    // And from an anonymous reader.
    expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(null))).toBeNull();
  });

  it('lets a second user read an UNLISTED wall by uuid', async () => {
    const { wall } = await createPublishedWall(OWNER, { isUnlisted: true });

    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))) as {
      uuid: string;
      viewerCanEdit: boolean;
    } | null;
    expect(read?.uuid).toBe(wall.uuid);
    // Readable, not editable.
    expect(read?.viewerCanEdit).toBe(false);
  });

  it('reads a wall through board(boardUuid) by the WALL rule, not the anonymous board mask', async () => {
    // `board(boardUuid)` and `boardBySlug(slug)` resolve the same `user_boards`
    // row `sprayWall(uuid)` does, so they have to answer the same way. For a
    // catalogue board the rule is "any signed-in caller may follow a direct
    // link, anonymous callers only reach public rows"; for a photograph of
    // somebody's living room it is the wall's own rule, and the KEY decides:
    // a uuid is 122 unguessable bits, a slug is derived from the wall's name.
    const unlisted = await createPublishedWall(OWNER, { isUnlisted: true });
    const unlistedBoard = (await socialBoardQueries.board({}, { boardUuid: unlisted.wall.uuid }, ctxFor(null))) as {
      uuid: string;
    } | null;
    expect(unlistedBoard?.uuid).toBe(unlisted.wall.uuid);

    const [unlistedRow] = (await db.execute(
      sql`SELECT slug FROM user_boards WHERE uuid = ${unlisted.wall.uuid}`,
    )) as unknown as Array<{ slug: string }>;
    // The slug is a guess, so it stays shut even though the uuid is open.
    expect(await socialBoardQueries.boardBySlug({}, { slug: unlistedRow.slug }, ctxFor(null))).toBeNull();

    const privateWall = await createPublishedWall(OWNER);
    const [privateRow] = (await db.execute(
      sql`SELECT slug FROM user_boards WHERE uuid = ${privateWall.wall.uuid}`,
    )) as unknown as Array<{ slug: string }>;
    expect(await socialBoardQueries.board({}, { boardUuid: privateWall.wall.uuid }, ctxFor(null))).toBeNull();
    expect(await socialBoardQueries.boardBySlug({}, { slug: privateRow.slug }, ctxFor(null))).toBeNull();
    // A signed-in stranger gets no further than an anonymous one: private means
    // private, and holding no uuid for it is the whole of the difference.
    expect(await socialBoardQueries.board({}, { boardUuid: privateWall.wall.uuid }, ctxFor(STRANGER))).toBeNull();
    // The owner still reads their own wall through it.
    const ownerRead = (await socialBoardQueries.board({}, { boardUuid: privateWall.wall.uuid }, ctxFor(OWNER))) as {
      uuid: string;
    } | null;
    expect(ownerRead?.uuid).toBe(privateWall.wall.uuid);
  });

  it("opens an UNLISTED wall through boardBySlug only when the request carries that wall's uuid", async () => {
    // The web share link is `/b/{slug}/...?wall=<uuid>`. The slug is the guess,
    // the uuid is the capability, and www forwards it as `wallUuid`.
    // Use the executable schema so the routing selection reaches the resolver.
    const { schema } = await import('../graphql/index');
    const { graphql } = createRequire(import.meta.url)('graphql') as typeof GraphQLModule;
    const slugOf = async (wallUuid: string) => {
      const [row] = (await db.execute(sql`SELECT slug FROM user_boards WHERE uuid = ${wallUuid}`)) as unknown as Array<{
        slug: string;
      }>;
      return row.slug;
    };
    const readBySlug = async (slug: string, wallUuid: string | undefined, viewer: string | null) => {
      const result = await graphql({
        schema,
        source: `
          query BoardBySlugWithWall($slug: String!, $wallUuid: ID) {
            boardBySlug(slug: $slug, wallUuid: $wallUuid) { uuid }
          }
        `,
        contextValue: ctxFor(viewer),
        variableValues: { slug, wallUuid },
      });
      expect(result.errors).toBeUndefined();
      return result.data?.boardBySlug as { uuid: string } | null;
    };

    const unlisted = await createPublishedWall(OWNER, { isUnlisted: true });
    const unlistedSlug = await slugOf(unlisted.wall.uuid);

    // The right uuid opens it, signed out or signed in as a stranger.
    expect((await readBySlug(unlistedSlug, unlisted.wall.uuid, null))?.uuid).toBe(unlisted.wall.uuid);
    expect((await readBySlug(unlistedSlug, unlisted.wall.uuid, STRANGER))?.uuid).toBe(unlisted.wall.uuid);

    // A WRONG uuid is no capability: a random one, and another unlisted wall's
    // real uuid. Without the pairing, one leaked uuid would open every slug.
    const otherUnlisted = await createPublishedWall(OWNER, { isUnlisted: true });
    expect(await readBySlug(unlistedSlug, uuidv4(), null)).toBeNull();
    expect(await readBySlug(unlistedSlug, otherUnlisted.wall.uuid, null)).toBeNull();
    expect(await readBySlug(unlistedSlug, otherUnlisted.wall.uuid, STRANGER)).toBeNull();

    // A PRIVATE wall stays shut even with its own uuid: its owner sent nobody a link.
    const privateWall = await createPublishedWall(OWNER);
    const privateSlug = await slugOf(privateWall.wall.uuid);
    expect(await readBySlug(privateSlug, privateWall.wall.uuid, null)).toBeNull();
    expect(await readBySlug(privateSlug, privateWall.wall.uuid, STRANGER)).toBeNull();
    // Its owner still reads it, with or without the param.
    expect((await readBySlug(privateSlug, privateWall.wall.uuid, OWNER))?.uuid).toBe(privateWall.wall.uuid);
    expect((await readBySlug(privateSlug, undefined, OWNER))?.uuid).toBe(privateWall.wall.uuid);

    // An admin-hidden wall: the link its owner sent before the hide stops working.
    await db.execute(sql`UPDATE spray_walls SET hidden_at = now() WHERE board_uuid = ${unlisted.wall.uuid}`);
    expect(await readBySlug(unlistedSlug, unlisted.wall.uuid, null)).toBeNull();
    expect(await readBySlug(unlistedSlug, unlisted.wall.uuid, STRANGER)).toBeNull();
  });

  it('refuses every wall mutation from a user who does not own the wall', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER, { isUnlisted: true });
    const photoId = registerUploadedPhoto(wall.uuid);

    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId, holds: [{ cx: 5, cy: 5, r: 5 }] } },
        ctxFor(STRANGER),
      ),
    ).rejects.toThrow(/not authorized/i);

    await expect(
      sprayWallMutations.createSprayWallVersion({}, { input: { wallUuid: wall.uuid, photoId } }, ctxFor(STRANGER)),
    ).rejects.toThrow(/not authorized/i);

    await expect(
      sprayWallMutations.publishSprayWallVersion({}, { input: { versionId } }, ctxFor(STRANGER)),
    ).rejects.toThrow(/not authorized/i);

    await expect(sprayWallMutations.deleteSprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))).rejects.toThrow(
      /not authorized/i,
    );
  });

  it("lets a gym EDITOR see a gym's wall but never edit its holds", async () => {
    // The epic's decision, and the reason `requireBoardEditAccess` is reused
    // unchanged: a gym editor can edit the gym's page. A wall belongs to the
    // person who photographed it.
    const { wall, versionId } = await createPublishedWall(OWNER);

    const gymUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO gyms (uuid, name, slug, owner_id, is_public, created_at, updated_at)
      VALUES (${gymUuid}, 'Spray Gym', ${gymUuid}, ${OWNER}, true, now(), now())
    `);
    const [gym] = (await db.execute(sql`SELECT id FROM gyms WHERE uuid = ${gymUuid}`)) as unknown as Array<{
      id: number;
    }>;
    await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${wall.uuid}`);
    await db.execute(sql`
      INSERT INTO gym_members (gym_id, user_id, role, created_at)
      VALUES (${gym.id}, ${GYM_EDITOR}, 'editor', now())
    `);

    // Gym membership is what grants VIEW access to a private gym wall.
    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(GYM_EDITOR))) as {
      viewerCanEdit: boolean;
    } | null;
    expect(read).not.toBeNull();
    expect(read!.viewerCanEdit).toBe(false);

    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId, holds: [{ cx: 5, cy: 5, r: 5 }] } },
        ctxFor(GYM_EDITOR),
      ),
    ).rejects.toThrow(/not authorized/i);
  });

  it('never resolves an UNLISTED wall by layoutId, for anyone but a principal', async () => {
    // Layout ids come out of `spray_wall_catalog_id_seq` — 1, 2, 3, … — so if
    // unlisted were world-readable here, an anonymous caller could walk the
    // sequence and collect a live presigned photo of every unlisted home wall in
    // the database. Unlisted is a uuid capability and nothing else.
    const { wall } = await createPublishedWall(OWNER, { isUnlisted: true });

    expect(await sprayWallQueries.sprayWallByLayout({}, { layoutId: wall.layoutId }, ctxFor(null))).toBeNull();
    expect(await sprayWallQueries.sprayWallByLayout({}, { layoutId: wall.layoutId }, ctxFor(STRANGER))).toBeNull();

    // The uuid path still works for both, because that is the capability.
    expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))).not.toBeNull();

    // And the owner can still reach their own wall by layout id.
    expect(await sprayWallQueries.sprayWallByLayout({}, { layoutId: wall.layoutId }, ctxFor(OWNER))).not.toBeNull();
  });

  it('still resolves a PUBLIC wall by layoutId for an anonymous caller', async () => {
    // Guards the guard: a by-layout rule that refused everything would pass the
    // test above for the wrong reason.
    const { wall } = await createPublishedWall(OWNER, { isPublic: true });
    expect(await sprayWallQueries.sprayWallByLayout({}, { layoutId: wall.layoutId }, ctxFor(null))).not.toBeNull();
  });

  describe('setting climbs with the share link', () => {
    // The crew case the epic wants: somebody photographs their home wall, sends
    // the link, and the crew sets climbs on it. The link's uuid is the capability;
    // the layoutId in the request is not, because it comes out of a sequence.
    async function saveAs(
      userId: string | null,
      wall: CreatedWall,
      holdIds: number[],
      extra: Record<string, unknown> = {},
    ) {
      return climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name: 'Crew climb',
            isDraft: false,
            frames: framesFor(holdIds),
            angle: 40,
            userGrade: '6b/V4',
            ...extra,
          },
        },
        ctxFor(userId),
      );
    }

    it('accepts a link-holder who presents the wall uuid on an UNLISTED wall', async () => {
      const { wall, holdIds } = await createPublishedWall(OWNER, { isUnlisted: true });

      const saved = (await saveAs(STRANGER, wall, holdIds, { sprayWallUuid: wall.uuid })) as { uuid: string };

      const [climb] = (await db.execute(sql`
        SELECT layout_id, board_type, user_id, compatible_size_ids FROM board_climbs WHERE uuid = ${saved.uuid}
      `)) as unknown as Array<{
        layout_id: number;
        board_type: string;
        user_id: string;
        compatible_size_ids: number[];
      }>;
      expect(climb.board_type).toBe('spray');
      expect(climb.layout_id).toBe(wall.layoutId);
      expect(climb.user_id).toBe(STRANGER);
      expect(climb.compatible_size_ids).toEqual([wall.sizeId]);
    });

    it('refuses the same link-holder without the uuid', async () => {
      const { wall, holdIds } = await createPublishedWall(OWNER, { isUnlisted: true });
      await expect(saveAs(STRANGER, wall, holdIds)).rejects.toThrow(/could not be found/i);
    });

    it('refuses a uuid that belongs to a DIFFERENT wall', async () => {
      // The pairing is the whole check: without it one leaked uuid would authorize
      // writes to every wall in the sequence.
      const target = await createPublishedWall(OWNER, { isUnlisted: true });
      const elsewhere = await createPublishedWall(OWNER, { isUnlisted: true });

      await expect(
        saveAs(STRANGER, target.wall, target.holdIds, { sprayWallUuid: elsewhere.wall.uuid }),
      ).rejects.toThrow(/could not be found/i);
    });

    it('refuses a PRIVATE wall even with the correct uuid', async () => {
      // Private means private: the owner has not handed a link to anybody.
      const { wall, holdIds } = await createPublishedWall(OWNER);
      await expect(saveAs(STRANGER, wall, holdIds, { sprayWallUuid: wall.uuid })).rejects.toThrow(
        /could not be found/i,
      );
    });

    it('lets a link-holder EDIT the climb they set, and only with the uuid', async () => {
      const { wall, holdIds } = await createPublishedWall(OWNER, { isUnlisted: true });
      const saved = (await saveAs(STRANGER, wall, holdIds, { sprayWallUuid: wall.uuid })) as { uuid: string };

      // An edit resolves the wall from the STORED layoutId, which is no more a
      // secret than the one on the create — so it needs the capability too.
      await expect(
        climbMutations.updateClimb(
          {},
          { input: { uuid: saved.uuid, boardType: 'spray', name: 'Renamed' } },
          ctxFor(STRANGER),
        ),
      ).rejects.toThrow(/could not be found/i);

      await expect(
        climbMutations.updateClimb(
          {},
          { input: { uuid: saved.uuid, boardType: 'spray', name: 'Renamed', sprayWallUuid: wall.uuid } },
          ctxFor(STRANGER),
        ),
      ).resolves.toMatchObject({ uuid: saved.uuid });
    });

    it('does not need the uuid from the owner or a gym member', async () => {
      // Ignored when the caller is already a principal, so a client may send it
      // unconditionally.
      const { wall, holdIds } = await createPublishedWall(OWNER, { isUnlisted: true });
      await expect(saveAs(OWNER, wall, holdIds)).resolves.toMatchObject({ uuid: expect.any(String) });
    });

    it('still refuses a climb on a wall the caller has no claim on at all', async () => {
      // A PRIVATE wall, no uuid — the case the by-layout rule exists for.
      const { wall, holdIds } = await createPublishedWall(OWNER);
      await expect(saveAs(STRANGER, wall, holdIds)).rejects.toThrow(/could not be found/i);
    });
  });

  it('hides a draft version from a viewer who cannot edit', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER, { isUnlisted: true });
    await openHoldEditDraft(wall.uuid, versionId);

    const asOwner = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
      versions: Array<{ status: string }>;
    };
    expect(asOwner.versions.map((version) => version.status)).toEqual(['DRAFT', 'PUBLISHED']);

    const asStranger = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))) as {
      versions: Array<{ status: string }>;
    };
    expect(asStranger.versions.map((version) => version.status)).toEqual(['PUBLISHED']);

    // And the half-finished hold edit is not renderable by them either.
    expect(
      await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid, version: 2 }, ctxFor(STRANGER)),
    ).toBeNull();
  });

  it('lists only the caller’s own walls', async () => {
    await createPublishedWall(OWNER);
    await createPublishedWall(STRANGER);

    const mine = (await sprayWallQueries.mySprayWalls({}, {}, ctxFor(OWNER))) as Array<{ viewerCanEdit: boolean }>;
    expect(mine).toHaveLength(1);
    expect(mine[0].viewerCanEdit).toBe(true);
  });
});

/**
 * A wall device (an ESP32 controller, or an external projector) authenticates
 * with a controller API key. Its socket has no `userId`; the key's owner rides
 * in `controllerOwnerUserId`, which only the wall visibility check honours
 * (`readViewerIdForBoard`), on the owner's own walls. Everything the response
 * projects for a viewer stays signed-out.
 */
describe('a wall device key reading hold coordinates', () => {
  async function deviceCtx(ownerId: string): Promise<ConnectionContext> {
    const apiKey = `sw-device-key-${uuidv4()}`;
    const [controller] = await db
      .insert(esp32Controllers)
      .values({ userId: ownerId, apiKey, boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1' })
      .returning({ id: esp32Controllers.id });
    return {
      connectionId: `device-${ownerId}-${uuidv4()}`,
      transport: 'ws',
      isAuthenticated: false,
      controllerId: controller.id,
      controllerApiKey: apiKey,
      controllerOwnerUserId: ownerId,
    } as unknown as ConnectionContext;
  }

  beforeEach(() => {
    resetControllerOwnerChecksForTests();
  });

  it("reads its owner's private wall: render data, holds and the wall itself", async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);
    const ownerKey = await deviceCtx(OWNER);

    const renderData = (await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid }, ownerKey)) as {
      versionNumber: number;
      boardWidth: number;
      boardHeight: number;
      homography: number[];
      holds: Array<{ id: number; cx: number; cy: number; r: number }>;
      wall: { uuid: string; viewerCanEdit: boolean };
    } | null;
    expect(renderData).not.toBeNull();
    expect(new Set(renderData?.holds.map((hold) => hold.id))).toEqual(new Set(holdIds));
    expect(renderData?.homography).toHaveLength(9);
    // Reading is all a key does: it never edits the wall.
    expect(renderData?.wall.viewerCanEdit).toBe(false);

    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ownerKey)) as {
      uuid: string;
      viewerCanEdit: boolean;
    } | null;
    expect(read?.uuid).toBe(wall.uuid);
    expect(read?.viewerCanEdit).toBe(false);
  });

  it('projects nothing owner-only for a key, even on a hidden wall it may still read', async () => {
    const { wall } = await createPublishedWall(OWNER);
    await db.update(sprayWalls).set({ hiddenAt: new Date() }).where(eq(sprayWalls.boardUuid, wall.uuid));

    type ProjectedWall = {
      trainingConsent: boolean | null;
      pendingVisibility: unknown;
      hiddenAt: string | null;
      board: {
        canEdit: boolean;
        isFollowedByMe: boolean;
        isPinnedByMe: boolean;
        sprayImport: unknown;
      };
    };
    const asKey = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, await deviceCtx(OWNER))) as ProjectedWall;
    expect(asKey).not.toBeNull();
    expect(asKey).toMatchObject({ trainingConsent: null, pendingVisibility: null, hiddenAt: null });
    expect(asKey.board).toMatchObject({
      canEdit: false,
      isFollowedByMe: false,
      isPinnedByMe: false,
      sprayImport: null,
    });

    const renderData = (await sprayWallQueries.sprayWallRenderData(
      {},
      { uuid: wall.uuid },
      await deviceCtx(OWNER),
    )) as {
      wall: ProjectedWall;
    } | null;
    expect(renderData?.wall).toMatchObject({ trainingConsent: null, hiddenAt: null });
    expect(renderData?.wall.board.canEdit).toBe(false);

    // The signed-in owner still gets their own fields: it is the key that is not the owner.
    const asOwner = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as ProjectedWall;
    expect(asOwner.hiddenAt).not.toBeNull();
    expect(asOwner.trainingConsent).not.toBeNull();
    expect(asOwner.board.canEdit).toBe(true);
  });

  it("gets nothing from another user's key, or a key with no registration behind it", async () => {
    const { wall } = await createPublishedWall(OWNER);
    const strangerKey = await deviceCtx(STRANGER);
    const unregistered = {
      ...(await deviceCtx(OWNER)),
      controllerId: uuidv4(),
    } as ConnectionContext;

    for (const ctx of [strangerKey, unregistered]) {
      expect(await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid }, ctx)).toBeNull();
      expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctx)).toBeNull();
    }
  });

  it('returns null render data for a wall that has never been published', async () => {
    const wall = await createWall(OWNER);
    expect(await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid }, await deviceCtx(OWNER))).toBeNull();
  });

  it('is still not signed in: a mutation and a signed-in-only read refuse the key', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);
    const ownerKey = await deviceCtx(OWNER);

    await expect(
      sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ownerKey),
    ).rejects.toThrow();
    await expect(sprayWallQueries.sprayWallHoldUsage({}, { wallUuid: wall.uuid, holdIds }, ownerKey)).rejects.toThrow();
    // The refused update changed nothing: the wall is still private.
    expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))).toBeNull();
  });
});

describe('removing holds', () => {
  it('stamps a removal for a hold from an earlier version and deletes one drawn in this draft', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);

    const reset = await openHoldEditDraft(wall.uuid, versionId);

    const [freshHold] = (await sprayWallMutations.upsertSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: reset.id, holds: [{ cx: 700, cy: 500, r: 22 }] } },
      ctxFor(OWNER),
    )) as Array<{ id: number }>;

    const removed = await sprayWallMutations.removeSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: reset.id, holdIds: [holdIds[0], freshHold.id] } },
      ctxFor(OWNER),
    );
    expect(removed).toBe(2);

    const rows = (await db.execute(sql`
      SELECT hold_id, removed_version_id FROM spray_wall_holds
      WHERE wall_id = (SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId})
      ORDER BY hold_id
    `)) as unknown as Array<{ hold_id: number; removed_version_id: number | null }>;

    // The hold drawn in THIS draft is gone: it was never on the real wall.
    expect(rows.some((row) => row.hold_id === freshHold.id)).toBe(false);
    // The one installed by version 1 is stamped, never deleted: a climb set on it
    // has to stay findable and countable.
    expect(rows.find((row) => row.hold_id === holdIds[0])!.removed_version_id).not.toBeNull();
  });

  it('never revives an ABANDONED draft\u2019s holds in a later published version', async () => {
    // Version numbers are handed out when a photo is uploaded, so a draft nobody
    // finished still owns one. Bounded on the number alone, v2's holds would come
    // back as alive at v3 — holds nobody ever screwed to the wall, which climbs
    // could then be set on.
    const { wall, holdIds } = await createPublishedWall(OWNER);

    // v2: a draft that drew a hold and marked one removed, then was walked away
    // from. Built by hand — the API enforces one open draft, so this is the shape
    // of a row that predates that rule, and the landed-version bound is what keeps
    // it harmless.
    const abandonedId = await abandonedDraftRow(wall.layoutId, 2);
    const [{ id: ghostHoldId }] = (await db.execute(sql`
      INSERT INTO spray_wall_holds (wall_id, hold_id, cx, cy, r, installed_version_id, source, created_at, updated_at)
      VALUES ((SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId}),
              nextval('spray_hold_catalog_id_seq')::int, 200, 200, 20, ${abandonedId}, 'manual', now(), now())
      RETURNING hold_id AS id
    `)) as unknown as Array<{ id: number }>;
    const ghostHold = { id: Number(ghostHoldId) };
    await db.execute(sql`
      UPDATE spray_wall_holds SET removed_version_id = ${abandonedId}
      WHERE wall_id = (SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId}) AND hold_id = ${holdIds[1]}
    `);

    // v3: the hold edit that actually happened. Also built by hand, because v2 is
    // still an open draft and the one-draft rule refuses a second CREATE —
    // publishing is still allowed, which is the path under test.
    const realId = await abandonedDraftRow(wall.layoutId, 3);
    const [{ id: realHoldId }] = (await db.execute(sql`
      INSERT INTO spray_wall_holds (wall_id, hold_id, cx, cy, r, installed_version_id, source, created_at, updated_at)
      VALUES ((SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId}),
              nextval('spray_hold_catalog_id_seq')::int, 400, 200, 20, ${realId}, 'manual', now(), now())
      RETURNING hold_id AS id
    `)) as unknown as Array<{ id: number }>;
    const realHold = { id: Number(realHoldId) };
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: realId } }, ctxFor(OWNER));

    const renderData = (await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
      versionNumber: number;
      holds: Array<{ id: number }>;
    };
    expect(renderData.versionNumber).toBe(3);
    const aliveIds = renderData.holds.map((hold) => hold.id);

    // v2's addition never happened…
    expect(aliveIds).not.toContain(ghostHold.id);
    // …and neither did its removal.
    expect(aliveIds).toContain(holdIds[1]);
    expect(aliveIds).toContain(realHold.id);

    // The published hold count agrees with the render payload.
    const [row] = (await db.execute(
      sql`SELECT hold_count FROM spray_walls WHERE layout_id = ${wall.layoutId}`,
    )) as unknown as Array<{ hold_count: number }>;
    expect(row.hold_count).toBe(aliveIds.length);

    // And the climb gate agrees too: the ghost hold is not settable.
    await expect(
      climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name: 'Uses a ghost hold',
            isDraft: false,
            frames: framesFor([holdIds[0], ghostHold.id]),
            angle: 40,
            userGrade: '6b/V4',
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(new RegExp(`Hold ${ghostHold.id} is not on this wall`, 'i'));

    // The abandoned draft is still editable in its own right — the exclusion is
    // about other generations, not about drafts being unreadable.
    const abandonedRender = (await sprayWallQueries.sprayWallRenderData(
      {},
      { uuid: wall.uuid, version: 2 },
      ctxFor(OWNER),
    )) as { holds: Array<{ id: number }> };
    expect(abandonedRender.holds.map((hold) => hold.id)).toContain(ghostHold.id);
    expect(abandonedRender.holds.map((hold) => hold.id)).not.toContain(realHold.id);
  });

  it('refuses a hold that is not on the wall', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER);
    const reset = await openHoldEditDraft(wall.uuid, versionId);

    await expect(
      sprayWallMutations.removeSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId: reset.id, holdIds: [999_999] } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/not on this wall/i);
  });
});

describe('saveClimb on a spray wall', () => {
  it('publishes a climb with no grade, ungraded, and takes an older app\u2019s grade as provisional', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);
    const frames = framesFor(holdIds);

    // No grade: the first ascent grades it (#5971). It publishes with a stats row
    // and no grade, so it is in the list as a project and out of grade filters.
    const ungraded = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Ungraded traverse',
          isDraft: false,
          frames: framesFor([holdIds[0], holdIds[2]]),
          angle: 40,
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };
    const [ungradedStats] = (await db.execute(sql`
      SELECT display_difficulty, tick_graded_at FROM board_climb_stats WHERE climb_uuid = ${ungraded.uuid}
    `)) as unknown as Array<{ display_difficulty: number | null; tick_graded_at: string | null }>;
    expect(ungradedStats).toEqual({ display_difficulty: null, tick_graded_at: null });

    const saved = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Blue traverse',
          isDraft: false,
          frames,
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    const [climb] = (await db.execute(sql`
      SELECT hold_fingerprint, compatible_size_ids, required_set_ids, missing_hold_count, is_listed
      FROM board_climbs WHERE uuid = ${saved.uuid}
    `)) as unknown as Array<Record<string, unknown>>;

    // Written HERE because a wall has no Aurora sync to come back and fill it in;
    // without it the per-wall duplicate gate has nothing to key on.
    expect(climb.hold_fingerprint).toBeTruthy();
    // The wall's own size and nothing else — and NOT whatever the unscoped
    // compatible_size_ids join in populateDenormalizedColumns produced.
    expect(climb.compatible_size_ids).toEqual([wall.sizeId]);
    expect(climb.required_set_ids).toEqual([1]);
    expect(climb.missing_hold_count).toBe(0);
    expect(climb.is_listed).toBe(true);

    // An older app still sends the setter's grade. It is seeded unstamped, which
    // is what marks it provisional: the first graded send replaces it.
    const [stats] = (await db.execute(sql`
      SELECT display_difficulty, difficulty_average, angle, tick_graded_at
      FROM board_climb_stats WHERE climb_uuid = ${saved.uuid}
    `)) as unknown as Array<{
      display_difficulty: number;
      difficulty_average: number;
      angle: number;
      tick_graded_at: string | null;
    }>;
    expect(stats.display_difficulty).toBe(18);
    expect(stats.difficulty_average).toBe(18);
    expect(stats.angle).toBe(40);
    expect(stats.tick_graded_at).toBeNull();
  });

  it('refuses a grade the Boardsesh scale does not know', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);
    await expect(
      climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name: 'Nonsense grade',
            isDraft: false,
            frames: framesFor(holdIds),
            angle: 40,
            userGrade: 'V99',
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/not a grade/i);
  });

  it('refuses a hold that is not alive on the wall', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);

    // Take one hold off the wall through a published hold edit, while the wall
    // has no climbs and its holds are still free.
    const edit = await openHoldEditDraft(wall.uuid, versionId);
    await sprayWallMutations.removeSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: edit.id, holdIds: [holdIds[2]] } },
      ctxFor(OWNER),
    );
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: edit.id } }, ctxFor(OWNER));

    await expect(
      climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name: 'Uses a gone hold',
            isDraft: false,
            frames: framesFor(holdIds),
            angle: 40,
            userGrade: '6b/V4',
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(new RegExp(`Hold ${holdIds[2]} is not on this wall`, 'i'));

    // The surviving two still work, so the rejection is about the dead hold and
    // not about spray climbs in general.
    await expect(
      climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name: 'Uses live holds',
            isDraft: false,
            frames: framesFor([holdIds[0], holdIds[1]]),
            angle: 40,
            userGrade: '4a/V0',
          },
        },
        ctxFor(OWNER),
      ),
    ).resolves.toMatchObject({ uuid: expect.any(String) });
  });

  it('refuses a hold that only an unpublished DRAFT has drawn', async () => {
    // The published version is the generation a climb is set against. A hold the
    // owner drew mid-edit is not on the real wall yet, so publishing a climb on
    // it would make a climb nobody can do — and the check reads the published set
    // rather than "removed_version_id IS NULL" precisely to catch this.
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);

    const draft = await openHoldEditDraft(wall.uuid, versionId);
    const [draftOnlyHold] = (await sprayWallMutations.upsertSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: draft.id, holds: [{ cx: 640, cy: 300, r: 26 }] } },
      ctxFor(OWNER),
    )) as Array<{ id: number }>;

    await expect(
      climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name: 'Uses an unpublished hold',
            isDraft: false,
            frames: framesFor([holdIds[0], draftOnlyHold.id]),
            angle: 40,
            userGrade: '6b/V4',
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(new RegExp(`Hold ${draftOnlyHold.id} is not on this wall`, 'i'));

    // And the climber-facing render payload does not show it either: version 1 is
    // still the published one.
    const renderData = (await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
      versionNumber: number;
      holds: Array<{ id: number }>;
    };
    expect(renderData.versionNumber).toBe(1);
    expect(renderData.holds.map((hold) => hold.id)).not.toContain(draftOnlyHold.id);

    // The editor, reading the draft explicitly, does see it — otherwise the
    // hold editor could not correct a hold it had just drawn.
    const draftRender = (await sprayWallQueries.sprayWallRenderData(
      {},
      { uuid: wall.uuid, version: 2 },
      ctxFor(OWNER),
    )) as { holds: Array<{ id: number }> };
    expect(draftRender.holds.map((hold) => hold.id)).toContain(draftOnlyHold.id);
  });

  it('refuses a climb on a wall the caller cannot see', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);

    // A layoutId is not authorization: without the wall resolve, any signed-in
    // caller could publish climbs into a stranger's private wall.
    await expect(
      climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name: 'Not my wall',
            isDraft: false,
            frames: framesFor(holdIds),
            angle: 40,
            userGrade: '6b/V4',
          },
        },
        ctxFor(STRANGER),
      ),
    ).rejects.toThrow(/could not be found/i);
  });

  it('takes no climbs at all on a wall with nothing published', async () => {
    const wall = await createWall(OWNER);
    const photoId = registerUploadedPhoto(wall.uuid);
    const draft = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId, anchors: ANCHORS } },
      ctxFor(OWNER),
    )) as { id: string };
    const [hold] = (await sprayWallMutations.upsertSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: draft.id, holds: [{ cx: 50, cy: 50, r: 20 }] } },
      ctxFor(OWNER),
    )) as Array<{ id: number }>;

    await expect(
      climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name: 'Too early',
            isDraft: false,
            frames: framesFor([hold.id]),
            angle: 40,
            userGrade: '4a/V0',
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/not on this wall/i);
  });

  it('announces to the feed for a public wall and stays silent for a private one', async () => {
    const privateWall = await createPublishedWall(OWNER);
    await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: privateWall.wall.layoutId,
          name: 'Quiet climb',
          isDraft: false,
          frames: framesFor(privateWall.holdIds),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    );
    // A feed event carries the climb name and the wall's layout id to every
    // follower, which would announce the existence of somebody's home wall.
    expect(publishedEvents.filter((event) => event.type === 'climb.created')).toHaveLength(0);

    const publicWall = await createPublishedWall(OWNER, { isPublic: true });
    await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: publicWall.wall.layoutId,
          name: 'Loud climb',
          isDraft: false,
          frames: framesFor(publicWall.holdIds),
          angle: 40,
          userGrade: '4a/V0',
        },
      },
      ctxFor(OWNER),
    );
    const announced = publishedEvents.filter((event) => event.type === 'climb.created');
    expect(announced).toHaveLength(1);
    expect(announced[0].metadata).toMatchObject({ climbName: 'Loud climb', difficultyName: '4a/V0' });
  });

  it('keeps a draft’s grade so the publish through updateClimb can find it', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);

    const draft = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Draft with a grade',
          isDraft: true,
          frames: framesFor(holdIds),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    // Seeded on the DRAFT: updateClimb's publish-time seed has no grade source to
    // reconstruct from, so skipping it here would lose the grade at publish.
    const [stats] = (await db.execute(sql`
      SELECT display_difficulty FROM board_climb_stats WHERE climb_uuid = ${draft.uuid}
    `)) as unknown as Array<{ display_difficulty: number }>;
    expect(stats.display_difficulty).toBe(18);

    await expect(
      climbMutations.updateClimb(
        {},
        { input: { uuid: draft.uuid, boardType: 'spray', isDraft: false } },
        ctxFor(OWNER),
      ),
    ).resolves.toMatchObject({ isDraft: false });
  });

  it('ignores a grade on an edit of a published climb: it changes through a proposal', async () => {
    // The picker is offered for the whole edit window, but `updateClimb` used to
    // resolve `userGrade` only while PUBLISHING — so a setter who moved the grade
    // got a success toast and a stats row that still said 6b/V4.
    const { wall, holdIds } = await createPublishedWall(OWNER);

    const published = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Graded too soft',
          isDraft: false,
          frames: framesFor(holdIds),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    await climbMutations.updateClimb(
      {},
      { input: { uuid: published.uuid, boardType: 'spray', userGrade: '7a/V6' } },
      ctxFor(OWNER),
    );

    const [stats] = (await db.execute(sql`
      SELECT display_difficulty, difficulty_average FROM board_climb_stats WHERE climb_uuid = ${published.uuid}
    `)) as unknown as Array<{ display_difficulty: number; difficulty_average: number }>;
    // Still 6b/V4 (18): an older app's edit carries the grade picker along, and
    // the edit lands, but the grade is a proposal's to change now (#5971).
    expect(stats.display_difficulty).toBe(18);
    expect(Number(stats.difficulty_average)).toBe(18);
  });

  it('ignores a grade edit on a draft, which stays a draft', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);

    const draft = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Regraded draft',
          isDraft: true,
          frames: framesFor(holdIds),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    await climbMutations.updateClimb(
      {},
      { input: { uuid: draft.uuid, boardType: 'spray', userGrade: '4a/V0' } },
      ctxFor(OWNER),
    );

    const [stats] = (await db.execute(sql`
      SELECT s.display_difficulty, c.is_draft
      FROM board_climb_stats s
      JOIN board_climbs c ON c.board_type = s.board_type AND c.uuid = s.climb_uuid
      WHERE s.climb_uuid = ${draft.uuid}
    `)) as unknown as Array<{ display_difficulty: number; is_draft: boolean }>;
    // The grade the draft was saved with; the edit's grade is ignored.
    expect(stats.display_difficulty).toBe(18);
    // Still a draft: an edit is not a publish.
    expect(stats.is_draft).toBe(true);
  });

  it('lets an edit through when its ignored grade is not on the scale', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);

    const published = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Well graded',
          isDraft: false,
          frames: framesFor(holdIds),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    // The grade on an edit is never read, so a bad one cannot fail the rename.
    await climbMutations.updateClimb(
      {},
      { input: { uuid: published.uuid, boardType: 'spray', name: 'Renamed', userGrade: 'V99' } },
      ctxFor(OWNER),
    );
    const [row] = (await db.execute(sql`
      SELECT c.name, s.display_difficulty
      FROM board_climbs c
      JOIN board_climb_stats s ON s.board_type = c.board_type AND s.climb_uuid = c.uuid
      WHERE c.uuid = ${published.uuid}
    `)) as unknown as Array<{ name: string; display_difficulty: number }>;
    expect(row).toEqual({ name: 'Renamed', display_difficulty: 18 });
  });

  it('publishes an ungraded draft through updateClimb, ungraded', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);

    const draft = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Ungraded draft',
          isDraft: true,
          frames: framesFor(holdIds),
          angle: 40,
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    // The first ascent grades it (#5971). The publish seeds an ungraded stats row,
    // so the climb is searchable at once.
    await climbMutations.updateClimb(
      {},
      { input: { uuid: draft.uuid, boardType: 'spray', isDraft: false } },
      ctxFor(OWNER),
    );
    const [stats] = (await db.execute(sql`
      SELECT s.display_difficulty, c.is_draft
      FROM board_climb_stats s
      JOIN board_climbs c ON c.board_type = s.board_type AND c.uuid = s.climb_uuid
      WHERE s.climb_uuid = ${draft.uuid}
    `)) as unknown as Array<{ display_difficulty: number | null; is_draft: boolean }>;
    expect(stats).toEqual({ display_difficulty: null, is_draft: false });
  });

  it('refuses an edit that moves a climb onto a hold that came off the wall', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);

    // The hold comes off first, while the wall has no climbs and its holds are free.
    const edit = await openHoldEditDraft(wall.uuid, versionId);
    await sprayWallMutations.removeSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: edit.id, holdIds: [holdIds[2]] } },
      ctxFor(OWNER),
    );
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: edit.id } }, ctxFor(OWNER));

    const saved = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Editable climb',
          isDraft: false,
          frames: framesFor([holdIds[0], holdIds[1]]),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    await expect(
      climbMutations.updateClimb(
        {},
        { input: { uuid: saved.uuid, boardType: 'spray', frames: framesFor(holdIds) } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/not on this wall/i);

    // The stored frames are untouched — a rejected edit must leave the row alone.
    const [row] = (await db.execute(
      sql`SELECT frames FROM board_climbs WHERE uuid = ${saved.uuid}`,
    )) as unknown as Array<{ frames: string }>;
    expect(row.frames).toBe(framesFor([holdIds[0], holdIds[1]]));
  });
});

describe('the caps, and the shapes the server refuses', () => {
  it('refuses the 11th wall', async () => {
    // The real bound on wall volume — the per-minute limiter is a spam ceiling,
    // not a budget.
    for (let created = 0; created < MAX_SPRAY_WALLS_PER_USER; created++) {
      await createWall(OWNER);
    }
    await expect(createWall(OWNER)).rejects.toThrow(
      new RegExp(`limit of ${MAX_SPRAY_WALLS_PER_USER} spray walls`, 'i'),
    );
    // Another climber is unaffected: the cap is per owner.
    await expect(createWall(STRANGER)).resolves.toMatchObject({ layoutId: expect.any(Number) });
  });

  it('refuses a version past the per-wall cap', async () => {
    const wall = await createWall(OWNER);
    // Publish each one: a wall carries at most one OPEN draft, so filling to the
    // cap means a run of published generations.
    // The first version is the wall's photo; every later one is a hold edit on it.
    const first = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId: registerUploadedPhoto(wall.uuid), anchors: ANCHORS } },
      ctxFor(OWNER),
    )) as { id: string };
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: first.id } }, ctxFor(OWNER));
    let publishedId = first.id;
    for (let created = 1; created < MAX_VERSIONS_PER_WALL; created++) {
      const version = await openHoldEditDraft(wall.uuid, publishedId);
      await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: version.id } }, ctxFor(OWNER));
      publishedId = version.id;
    }
    await expect(openHoldEditDraft(wall.uuid, publishedId)).rejects.toThrow(
      new RegExp(`limit of ${MAX_VERSIONS_PER_WALL} photos`, 'i'),
    );
  });

  it('refuses the hold that would take a wall past the per-wall cap', async () => {
    const wall = await createWall(OWNER);
    const photoId = registerUploadedPhoto(wall.uuid);
    const version = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId, anchors: ANCHORS } },
      ctxFor(OWNER),
    )) as { id: string };

    // Fill the wall exactly to the cap in one batch — which is legal, and is what
    // a dense detector run looks like.
    const toTheCap = Array.from({ length: MAX_HOLDS_PER_WALL }, (_, index) => ({
      cx: 10 + (index % 700),
      cy: 10 + Math.floor(index / 700),
      r: 12,
    }));
    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId: version.id, holds: toTheCap } },
        ctxFor(OWNER),
      ),
    ).resolves.toHaveLength(MAX_HOLDS_PER_WALL);

    // The next one is refused on the RESULTING TOTAL, not on the batch size — the
    // cap bounds what an editor session and a reset match hold in memory at once,
    // so it cannot be dodged by sending one hold at a time.
    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId: version.id, holds: [{ cx: 900, cy: 900, r: 12 }] } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(new RegExp(`at most ${MAX_HOLDS_PER_WALL} holds`, 'i'));

    const [{ holds }] = (await db.execute(
      sql`SELECT count(*)::int AS holds FROM spray_wall_holds`,
    )) as unknown as Array<{ holds: number }>;
    expect(holds).toBe(MAX_HOLDS_PER_WALL);
  });

  it('refuses a removal batch that repeats one hold id', async () => {
    // `removeSprayWallHolds` answers with `holdIds.length`, so [h, h, h] would tell
    // the client three holds came off the wall when one did.
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    const draft = await openHoldEditDraft(wall.uuid, versionId);

    await expect(
      sprayWallMutations.removeSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId: draft.id, holdIds: [holdIds[0], holdIds[0]] } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/same hold id appears twice/i);

    // The one-of-each form still works and reports honestly.
    await expect(
      sprayWallMutations.removeSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId: draft.id, holdIds: [holdIds[0], holdIds[1]] } },
        ctxFor(OWNER),
      ),
    ).resolves.toBe(2);
  });

  it('refuses a batch that repeats one hold id, which would bypass the cap', async () => {
    // Every occurrence of a repeated correction id becomes its OWN successor, while
    // the cap counts a supersede as net zero — so 1,500 copies of one id would turn
    // one physical hold into 1,500 live ones and sail past MAX_HOLDS_PER_WALL.
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    const draft = await openHoldEditDraft(wall.uuid, versionId);

    const repeated = Array.from({ length: MAX_HOLDS_PER_WALL }, () => ({
      id: holdIds[0],
      cx: 100,
      cy: 120,
      r: 24,
    }));

    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId: draft.id, holds: repeated } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/same hold id appears twice/i);

    // Even two copies are refused — the rule is "send each hold once", not a cap
    // side effect.
    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        {
          input: {
            wallUuid: wall.uuid,
            versionId: draft.id,
            holds: [
              { id: holdIds[0], cx: 100, cy: 120, r: 24 },
              { id: holdIds[0], cx: 200, cy: 220, r: 24 },
            ],
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/same hold id appears twice/i);

    // Nothing landed: the wall still carries exactly its original holds.
    const [{ holds }] = (await db.execute(sql`
      SELECT count(*)::int AS holds FROM spray_wall_holds
      WHERE wall_id = (SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId})
    `)) as unknown as Array<{ holds: number }>;
    expect(holds).toBe(holdIds.length);

    // …and a batch correcting each of two DIFFERENT holds once still works.
    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        {
          input: {
            wallUuid: wall.uuid,
            versionId: draft.id,
            holds: [
              { id: holdIds[0], cx: 111, cy: 121, r: 24 },
              { id: holdIds[1], cx: 222, cy: 222, r: 24 },
            ],
          },
        },
        ctxFor(OWNER),
      ),
    ).resolves.toHaveLength(2);
  });

  it("keeps a climb's compatible_size_ids to its OWN wall on a two-wall database", async () => {
    // `populateDenormalizedColumns` derives this column by joining every spray
    // size row whose edge box contains the climb's, with no layout scoping — so on
    // a second wall with a roomier frame the unasserted value would name both.
    const first = await createPublishedWall(OWNER);

    // A wall whose canonical frame strictly contains the first one's holds.
    const roomy = await createWall(OWNER);
    const roomyPhoto = registerUploadedPhoto(roomy.uuid, { width: 4000, height: 4000 });
    const roomyVersion = (await sprayWallMutations.createSprayWallVersion(
      {},
      {
        input: {
          wallUuid: roomy.uuid,
          photoId: roomyPhoto,
          anchors: [
            [0, 0],
            [4000, 0],
            [4000, 4000],
            [0, 4000],
          ],
        },
      },
      ctxFor(OWNER),
    )) as { id: string };
    await sprayWallMutations.upsertSprayWallHolds(
      {},
      { input: { wallUuid: roomy.uuid, versionId: roomyVersion.id, holds: [{ cx: 2000, cy: 2000, r: 40 }] } },
      ctxFor(OWNER),
    );
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: roomyVersion.id } }, ctxFor(OWNER));

    const saved = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: first.wall.layoutId,
          name: 'Only on wall one',
          isDraft: false,
          frames: framesFor(first.holdIds),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    const [climb] = (await db.execute(sql`
      SELECT edge_left, edge_right, edge_bottom, edge_top, compatible_size_ids, required_set_ids
      FROM board_climbs WHERE uuid = ${saved.uuid}
    `)) as unknown as Array<{
      edge_left: number;
      edge_right: number;
      edge_bottom: number;
      edge_top: number;
      compatible_size_ids: number[];
      required_set_ids: number[];
    }>;

    // Both walls' size rows carry a real edge box — `createSprayWallVersion` writes
    // it when the frame is decided — and the climb's box sits strictly inside BOTH.
    // So the unasserted derivation really would name both sizes, which is what
    // makes the next assertion a pin rather than a tautology.
    const sizeRows = (await db.execute(sql`
      SELECT id, edge_left, edge_right, edge_bottom, edge_top
      FROM board_product_sizes WHERE board_type = 'spray' ORDER BY id
    `)) as unknown as Array<{
      id: number;
      edge_left: number;
      edge_right: number;
      edge_bottom: number;
      edge_top: number;
    }>;
    expect(sizeRows.map((row) => row.id)).toEqual([first.wall.sizeId, roomy.sizeId]);
    for (const row of sizeRows) {
      expect(row.edge_left).toBe(0);
      expect(row.edge_bottom).toBe(0);
      expect(row.edge_right).toBeGreaterThan(climb.edge_right);
      expect(row.edge_top).toBeGreaterThan(climb.edge_top);
      expect(row.edge_left).toBeLessThan(climb.edge_left);
      expect(row.edge_bottom).toBeLessThan(climb.edge_bottom);
    }

    expect(climb.compatible_size_ids).toEqual([first.wall.sizeId]);
    expect(climb.compatible_size_ids).not.toContain(roomy.sizeId);
    expect(climb.required_set_ids).toEqual([1]);

    // …and an EDIT that moves the holds re-runs the same helper, so it needs its
    // own re-assertion. Pinned here rather than in a second fixture because the
    // two-wall database is what makes the derivation wrong in the first place.
    await climbMutations.updateClimb(
      {},
      { input: { uuid: saved.uuid, boardType: 'spray', frames: framesFor([first.holdIds[0], first.holdIds[1]]) } },
      ctxFor(OWNER),
    );
    const [edited] = (await db.execute(sql`
      SELECT compatible_size_ids, required_set_ids FROM board_climbs WHERE uuid = ${saved.uuid}
    `)) as unknown as Array<{ compatible_size_ids: number[]; required_set_ids: number[] }>;
    expect(edited.compatible_size_ids).toEqual([first.wall.sizeId]);
    expect(edited.required_set_ids).toEqual([1]);
  });

  it('refuses a degenerate anchor quad rather than pinning a broken frame', async () => {
    // On version 1 the anchors DEFINE the canonical frame, and every later version
    // inherits it — so four taps in a line would pin an 8x0 coordinate space on the
    // wall for good and land every hold ever drawn on it in the same pixel.
    const wall = await createWall(OWNER);
    const photoId = registerUploadedPhoto(wall.uuid);

    const collinear = [
      [0, 0],
      [100, 0],
      [200, 0],
      [300, 0],
    ];
    await expect(
      sprayWallMutations.createSprayWallVersion(
        {},
        { input: { wallUuid: wall.uuid, photoId, anchors: collinear } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/do not enclose a wall/i);

    const identical = [
      [50, 50],
      [50, 50],
      [50, 50],
      [50, 50],
    ];
    await expect(
      sprayWallMutations.createSprayWallVersion(
        {},
        { input: { wallUuid: wall.uuid, photoId, anchors: identical } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/do not enclose a wall/i);

    // Concave: clears the size and area rules, and its homography's denominator
    // crosses zero INSIDE the wall. The geometry rule lives in
    // `@boardsesh/spray-wall-geometry`; what this pins is that the Zod refine
    // actually reaches it from the resolver.
    await expect(
      sprayWallMutations.createSprayWallVersion(
        {},
        {
          input: {
            wallUuid: wall.uuid,
            photoId,
            anchors: [
              [0, 0],
              [100, 0],
              [40, 40],
              [0, 100],
            ],
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/do not enclose a wall/i);

    // A bow-tie, whose two lobes partly cancel in a shoelace test.
    await expect(
      sprayWallMutations.createSprayWallVersion(
        {},
        {
          input: {
            wallUuid: wall.uuid,
            photoId,
            anchors: [
              [0, 0],
              [100, 0],
              [0, 100],
              [140, 140],
            ],
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/do not enclose a wall/i);

    // A hard perspective trapezoid is NOT degenerate and still goes through.
    await expect(
      sprayWallMutations.createSprayWallVersion(
        {},
        {
          input: {
            wallUuid: wall.uuid,
            photoId,
            anchors: [
              [40, 60],
              [1100, 220],
              [1050, 820],
              [90, 700],
            ],
          },
        },
        ctxFor(OWNER),
      ),
    ).resolves.toMatchObject({ number: 1 });
  });

  it('refuses a movedFromHoldId that has never been on this wall', async () => {
    // Lineage, not geometry: a pointer at another wall's hold would name a
    // predecessor that was never there.
    const { wall, versionId } = await createPublishedWall(OWNER);
    const other = await createPublishedWall(OWNER);

    const draft = await openHoldEditDraft(wall.uuid, versionId);

    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        {
          input: {
            wallUuid: wall.uuid,
            versionId: draft.id,
            holds: [{ cx: 300, cy: 300, r: 20, movedFromHoldId: other.holdIds[0] }],
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/has never been on this wall/i);

    // A predecessor from THIS wall is accepted, even once it has come off — a
    // move's whole point is that the old hold is gone.
    const { holdIds } = {
      holdIds: (
        (await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
          holds: Array<{ id: number }>;
        }
      ).holds.map((hold) => hold.id),
    };
    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        {
          input: {
            wallUuid: wall.uuid,
            versionId: draft.id,
            holds: [{ cx: 310, cy: 310, r: 20, movedFromHoldId: holdIds[0] }],
          },
        },
        ctxFor(OWNER),
      ),
    ).resolves.toHaveLength(1);
  });

  it('degrades to a null photo instead of erroring when the bucket is unconfigured', async () => {
    // `SprayWallVersion.photo` is nullable for exactly this: minted per read, so a
    // backend with no `private` bucket has nothing to hand back, and a non-null
    // field would hard-error the whole `versions` list instead of one absent photo.
    const { wall } = await createPublishedWall(OWNER);
    const storage = await import('../storage/s3');
    vi.mocked(storage.isS3Configured).mockReturnValueOnce(false).mockReturnValueOnce(false);

    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
      versions: Array<{ photo: unknown; number: number }>;
    };
    expect(read.versions).toHaveLength(1);
    expect(read.versions[0].photo).toBeNull();

    // And the render payload, which CANNOT serve a null photo, returns null whole
    // rather than a half-built object.
    vi.mocked(storage.isS3Configured).mockReturnValueOnce(false).mockReturnValueOnce(false);
    expect(await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid }, ctxFor(OWNER))).toBeNull();
  });
});

describe('a private wall\u2019s climbs are not readable through the climb API', () => {
  // A spray climb is stored `is_listed = true` — that is what makes queue, play,
  // ticks and search work on a wall unchanged — so every predicate written for the
  // eight catalogue boards reads it as public. Layout ids come out of a sequence,
  // so each of these reads was an enumeration of every wall in the database.
  //
  // The contract for all of them: an EMPTY result, never an error, and never a
  // different shape — otherwise the response says which layout ids are private.

  const searchInputFor = (layoutId: number, sizeId: number) => ({
    boardName: 'spray',
    layoutId,
    sizeId,
    setIds: '1',
    angle: 40,
  });

  it('searchClimbs returns an empty page to a stranger and the climbs to the owner', async () => {
    const { wall } = await wallWithAClimb();
    const input = searchInputFor(wall.layoutId, wall.sizeId);

    for (const viewer of [null, STRANGER]) {
      const context = (await climbQueries.searchClimbs({}, { input }, ctxFor(viewer))) as {
        _cachedClimbs?: unknown[];
        _cachedTotalCount?: number;
      };
      expect(context._cachedClimbs).toEqual([]);
      expect(context._cachedTotalCount).toBe(0);
    }

    // The owner gets a real search context — no pre-baked empty — so the gate is
    // not simply refusing everyone.
    const asOwner = (await climbQueries.searchClimbs({}, { input }, ctxFor(OWNER))) as {
      _cachedClimbs?: unknown[];
      params: { layout_id: number };
    };
    expect(asOwner._cachedClimbs).toBeUndefined();
    expect(asOwner.params.layout_id).toBe(wall.layoutId);
  });

  it('never serves a spray search from the shared anonymous cache', async () => {
    // The Redis key is the board config with NO viewer in it, so one owner's page of
    // their own private wall would be handed to the next caller for that layout.
    const { wall } = await wallWithAClimb();
    const asOwner = (await climbQueries.searchClimbs(
      {},
      { input: searchInputFor(wall.layoutId, wall.sizeId) },
      ctxFor(OWNER),
    )) as { _isCacheable?: boolean };
    expect(asOwner._isCacheable).toBe(false);
  });

  it('searchClimbs still works for a PUBLIC wall, anonymously', async () => {
    const { wall } = await wallWithAClimb({ isPublic: true });
    const context = (await climbQueries.searchClimbs(
      {},
      { input: searchInputFor(wall.layoutId, wall.sizeId) },
      ctxFor(null),
    )) as { _cachedClimbs?: unknown[] };
    expect(context._cachedClimbs).toBeUndefined();
  });

  it('similarClimbs takes a bare hold set, so it needed the gate most', async () => {
    // `climbUuid` is optional here: posting holds with threshold 0 against a guessed
    // layoutId dumped the whole catalogue with no capability at all.
    const { wall, holdIds } = await wallWithAClimb();
    const input = {
      boardType: 'spray',
      layoutId: wall.layoutId,
      // `frames` instead of `climbUuid` — that is the whole point: no capability.
      frames: framesFor(holdIds),
      threshold: 0,
      limit: 20,
    };
    expect(await climbQueries.similarClimbs({}, { input }, ctxFor(null))).toEqual([]);
    expect(await climbQueries.similarClimbs({}, { input }, ctxFor(STRANGER))).toEqual([]);
  });

  it('setterStats hides the private wall\u2019s crew', async () => {
    const { wall } = await wallWithAClimb();
    const input = {
      boardName: 'spray',
      layoutId: wall.layoutId,
      sizeId: wall.sizeId,
      setIds: '1',
      angle: 40,
    };
    expect(await climbQueries.setterStats({}, { input }, ctxFor(STRANGER))).toEqual([]);
    expect((await climbQueries.setterStats({}, { input }, ctxFor(OWNER))).length).toBeGreaterThan(0);
  });

  it('newClimbFeed hides it, and it was the cheapest read of all', async () => {
    const { wall } = await wallWithAClimb();
    const input = { boardType: 'spray', layoutId: wall.layoutId, limit: 20, offset: 0 };

    const asStranger = await newClimbSubscriptionResolvers.Query.newClimbFeed({}, { input }, ctxFor(STRANGER));
    expect(asStranger.items).toEqual([]);
    expect(asStranger.totalCount).toBe(0);

    const asOwner = await newClimbSubscriptionResolvers.Query.newClimbFeed({}, { input }, ctxFor(OWNER));
    expect(asOwner.items.length).toBeGreaterThan(0);
  });

  it('the climb(uuid) read is gated by the WALL, not by holding the uuid', async () => {
    // A uuid is a 122-bit secret so this is not enumerable — but it is the path a
    // shared link takes, and a link that escaped once would otherwise serve a
    // private wall's climb forever.
    const { wall, climbUuid } = await wallWithAClimb();
    const args = {
      boardName: 'spray',
      layoutId: wall.layoutId,
      sizeId: wall.sizeId,
      setIds: '1',
      angle: 40,
      climbUuid,
    };
    expect(await climbQueries.climb({}, args, ctxFor(STRANGER))).toBeNull();
    expect(await climbQueries.climb({}, args, ctxFor(OWNER))).not.toBeNull();
  });

  it('the offline syncClimbs pull hands a stranger an empty page', async () => {
    // The highest-fidelity leak: this scope is `board_type` + `layout_id` and
    // nothing else — no is_listed, no is_draft — because it is a full row mirror.
    const { wall } = await wallWithAClimb();
    const args = { boardType: 'spray', layoutId: wall.layoutId, sizeId: wall.sizeId, cursor: null, limit: 50 };

    const asStranger = await syncQueries.syncClimbs({}, args, ctxFor(STRANGER));
    expect(asStranger.documents).toEqual([]);
    expect(asStranger.hasMore).toBe(false);

    const asOwner = await syncQueries.syncClimbs({}, args, ctxFor(OWNER));
    expect(asOwner.documents.length).toBeGreaterThan(0);
  });

  it('userClimbs does not leak a private wall through a public profile', async () => {
    // No board scoping at all on this one — a spray climb rode along with every
    // other board the climber has set on, layout id included.
    const { climbUuid } = await wallWithAClimb();

    const asStranger = (await setterFollowQueries.userClimbs(
      {},
      { input: { userId: OWNER, limit: 50, offset: 0 } },
      ctxFor(STRANGER),
    )) as { climbs: Array<{ uuid: string }>; totalCount: number };
    expect(asStranger.climbs.map((climb) => climb.uuid)).not.toContain(climbUuid);

    const asOwner = (await setterFollowQueries.userClimbs(
      {},
      { input: { userId: OWNER, limit: 50, offset: 0 } },
      ctxFor(OWNER),
    )) as { climbs: Array<{ uuid: string }> };
    expect(asOwner.climbs.map((climb) => climb.uuid)).toContain(climbUuid);
  });

  // ---- the TICK-shaped readers -------------------------------------------
  //
  // These do not take a board type or a layout from the caller at all — they walk
  // from a tick to its climb — so the gate cannot sit at the front of the resolver
  // and has to ride in the WHERE. They select the climb's name and frames, and the
  // epic decided private-wall ticks are the owner's logbook alone.

  /** An author's note makes the send eligible for discovery if the wall permits it. */
  async function tickOnAPrivateWall(overrides: Record<string, unknown> = {}) {
    const { wall, climbUuid } = await wallWithAClimb(overrides);
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, climb_uuid, board_type, angle, status, comment, climbed_at, created_at, updated_at)
      VALUES (${uuidv4()}, ${OWNER}, ${climbUuid}, 'spray', 40, 'send', 'Heel hook', now(), now(), now())
    `);
    return { wall, climbUuid };
  }

  it('globalAscentsFeed hides it from an anonymous reader, and shows the owner their own tick', async () => {
    const { climbUuid } = await tickOnAPrivateWall();
    const read = async (viewer: string | null) =>
      (
        (await socialFeedQueries.globalAscentsFeed({}, { input: { limit: 50, offset: 0 } }, ctxFor(viewer))) as {
          items: Array<{ climbUuid?: string }>;
        }
      ).items.map((item) => item.climbUuid);

    expect(await read(null)).not.toContain(climbUuid);
    expect(await read(STRANGER)).not.toContain(climbUuid);
    expect(await read(OWNER)).toContain(climbUuid);
  });

  it('followingAscentsFeed hides it from a follower', async () => {
    // Following somebody is not access to the inside of their garage.
    const { climbUuid } = await tickOnAPrivateWall();
    await db.execute(sql`
      INSERT INTO user_follows (follower_id, following_id, created_at)
      VALUES (${STRANGER}, ${OWNER}, now()) ON CONFLICT DO NOTHING
    `);

    const feed = (await socialFeedQueries.followingAscentsFeed(
      {},
      { input: { limit: 50, offset: 0 } },
      ctxFor(STRANGER),
    )) as { items: Array<{ climbUuid?: string }> };
    expect(feed.items.map((item) => item.climbUuid)).not.toContain(climbUuid);
  });

  it('trendingFeed hides the private wall even when the author wrote a note', async () => {
    const { climbUuid } = await tickOnAPrivateWall();
    const read = async (viewer: string | null) =>
      (
        (await activityFeedQueries.trendingFeed({}, { input: { limit: 50 } }, ctxFor(viewer))) as {
          items: Array<{ climbUuid?: string }>;
        }
      ).items.map((item) => item.climbUuid);

    expect(await read(null)).not.toContain(climbUuid);
    expect(await read(STRANGER)).not.toContain(climbUuid);
    expect(await read(OWNER)).toContain(climbUuid);
  });

  it('sessionDetail hides it, and its daily ids are handed out by the grouped feed', async () => {
    // `daily:<userId>:<day>` needs no auth and no secret, so the id is not a
    // capability — the wall's visibility has to decide.
    const { climbUuid } = await tickOnAPrivateWall();
    const [{ day }] = (await db.execute(sql`SELECT to_char(now(), 'YYYY-MM-DD') AS day`)) as unknown as Array<{
      day: string;
    }>;
    const sessionId = `daily:${OWNER}:${day}`;

    const read = async (viewer: string | null) => {
      const detail = (await sessionFeedQueries.sessionDetail({}, { sessionId }, ctxFor(viewer))) as {
        ticks?: Array<{ climbUuid?: string; climbName?: string }>;
      } | null;
      return (detail?.ticks ?? []).map((tick) => tick.climbUuid);
    };

    expect(await read(null)).not.toContain(climbUuid);
    expect(await read(STRANGER)).not.toContain(climbUuid);
    expect(await read(OWNER)).toContain(climbUuid);
  });

  it('a PUBLIC wall still reaches every one of those feeds', async () => {
    // Guards the guard: a condition that dropped every spray row would pass the
    // four tests above for the wrong reason.
    const { climbUuid } = await tickOnAPrivateWall({ isPublic: true });

    const global = (await socialFeedQueries.globalAscentsFeed(
      {},
      { input: { limit: 50, offset: 0 } },
      ctxFor(null),
    )) as { items: Array<{ climbUuid?: string }> };
    expect(global.items.map((item) => item.climbUuid)).toContain(climbUuid);

    const trending = (await activityFeedQueries.trendingFeed({}, { input: { limit: 50 } }, ctxFor(null))) as {
      items: Array<{ climbUuid?: string }>;
    };
    expect(trending.items.map((item) => item.climbUuid)).toContain(climbUuid);
  });

  it('smartPlaylist hydrates for the VIEWER, not the logbook owner', async () => {
    // The logbook branch has no owner check — anyone may ask for anyone's
    // FIVE_STARS — so hydrating with `input.userId` made every row load as if the
    // owner were asking, handing out a private wall's climb name and frames.
    const { climbUuid } = await wallWithAClimb();
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, climb_uuid, board_type, angle, status, quality, climbed_at, created_at, updated_at)
      VALUES (${uuidv4()}, ${OWNER}, ${climbUuid}, 'spray', 40, 'send', 5, now(), now(), now())
    `);

    const read = async (viewer: string | null) => {
      const result = (await smartPlaylist(
        {},
        { input: { type: 'FIVE_STARS', userId: OWNER, page: 0, pageSize: 50 } },
        ctxFor(viewer),
      )) as { climbs: Array<{ uuid: string }> };
      return result.climbs.map((climb) => climb.uuid);
    };

    expect(await read(null)).not.toContain(climbUuid);
    expect(await read(STRANGER)).not.toContain(climbUuid);
    expect(await read(OWNER)).toContain(climbUuid);
  });

  it('does not fan an ascent on a private wall out to followers', async () => {
    // `saveClimb` already withholds `climb.created` for a non-public wall, but the
    // ascent event carries the same payload — name, setter, layout id, frames — and
    // is fanned to every follower, where `activityFeed` serves it from `feed_items`.
    // The epic decided private-wall ticks are the owner's logbook alone.
    const privateWall = await wallWithAClimb();
    await db.execute(sql`
      INSERT INTO user_follows (follower_id, following_id, created_at)
      VALUES (${STRANGER}, ${OWNER}, now()) ON CONFLICT DO NOTHING
    `);

    publishedEvents.length = 0;
    await tickMutations.saveTick(
      {},
      {
        input: {
          climbUuid: privateWall.climbUuid,
          boardType: 'spray',
          angle: 40,
          status: 'send',
          attemptCount: 1,
          isMirror: false,
          isBenchmark: false,
          comment: '',
          climbedAt: new Date().toISOString(),
        },
      },
      ctxFor(OWNER),
    );
    // The fan-out is fire-and-forget, so let the microtask queue drain.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(publishedEvents.filter((event) => event.type === 'ascent.logged')).toHaveLength(0);

    // A PUBLIC wall still announces, so the gate is not silencing everything.
    const publicWall = await wallWithAClimb({ isPublic: true });
    publishedEvents.length = 0;
    await tickMutations.saveTick(
      {},
      {
        input: {
          climbUuid: publicWall.climbUuid,
          boardType: 'spray',
          angle: 40,
          status: 'send',
          attemptCount: 1,
          isMirror: false,
          isBenchmark: false,
          comment: '',
          climbedAt: new Date().toISOString(),
        },
      },
      ctxFor(OWNER),
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(publishedEvents.filter((event) => event.type === 'ascent.logged')).toHaveLength(1);
  });

  it('sessionSummary does not name a private wall\u2019s climb as the hardest send', async () => {
    // The summary is keyed on a session id alone and returns the hardest send's
    // climb NAME. It establishes no viewer at all, so the gate is deliberately the
    // strict one: only PUBLIC walls appear.
    const { wall, climbUuid } = await wallWithAClimb();
    const sessionId = uuidv4();
    await db.execute(sql`
      INSERT INTO board_sessions (id, board_path, created_by_user_id, started_at, ended_at, created_at, last_activity)
      VALUES (${sessionId}, ${`spray/${wall.layoutId}/${wall.sizeId}/1/40`}, ${OWNER}, now() - interval '1 hour', now(), now(), now())
    `);
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, climb_uuid, board_type, angle, status, difficulty, session_id, climbed_at, created_at, updated_at)
      VALUES (${uuidv4()}, ${OWNER}, ${climbUuid}, 'spray', 40, 'send', 18, ${sessionId}, now(), now(), now())
    `);

    const summary = (await generateSessionSummary(sessionId)) as { hardestClimb?: { climbName?: string } } | null;
    // The tick still counts towards the session; only the climb's NAME is withheld.
    expect(summary?.hardestClimb?.climbName ?? 'Unknown climb').not.toBe('Secret garage problem');

    // …and a PUBLIC wall's climb is named, so the gate is not blanking everything.
    const publicWall = await wallWithAClimb({ isPublic: true });
    const publicSessionId = uuidv4();
    await db.execute(sql`
      INSERT INTO board_sessions (id, board_path, created_by_user_id, started_at, ended_at, created_at, last_activity)
      VALUES (${publicSessionId}, ${`spray/${publicWall.wall.layoutId}/${publicWall.wall.sizeId}/1/40`}, ${OWNER}, now() - interval '1 hour', now(), now(), now())
    `);
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, climb_uuid, board_type, angle, status, difficulty, session_id, climbed_at, created_at, updated_at)
      VALUES (${uuidv4()}, ${OWNER}, ${publicWall.climbUuid}, 'spray', 40, 'send', 18, ${publicSessionId}, now(), now(), now())
    `);
    const publicSummary = (await generateSessionSummary(publicSessionId)) as {
      hardestClimb?: { climbName?: string };
    } | null;
    expect(publicSummary?.hardestClimb?.climbName).toBe('Secret garage problem');
  });

  it('revokes a FAVOURITE when the wall goes private again', async () => {
    // A favourite is a reference the user persisted, so it outlives the wall's
    // visibility — without the predicate it keeps returning name, description and
    // frames after the owner takes the wall private.
    const publicWall = await wallWithAClimb({ isPublic: true });
    await db.execute(sql`
      INSERT INTO user_favorites (user_id, climb_uuid, board_name, created_at)
      VALUES (${STRANGER}, ${publicWall.climbUuid}, 'spray', now())
    `);

    const read = async (viewer: string) => {
      const result = (await favoriteClimbsQuery.userFavoriteClimbs(
        {},
        {
          input: {
            boardName: 'spray',
            layoutId: publicWall.wall.layoutId,
            sizeId: publicWall.wall.sizeId,
            setIds: '1',
            angle: 40,
            page: 0,
            pageSize: 50,
          },
        },
        ctxFor(viewer),
      )) as { climbs: Array<{ uuid: string }>; totalCount: number };
      return result;
    };

    const whilePublic = await read(STRANGER);
    expect(whilePublic.climbs.map((climb) => climb.uuid)).toContain(publicWall.climbUuid);
    expect(whilePublic.totalCount).toBe(1);

    await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: publicWall.wall.uuid, isPublic: false } },
      ctxFor(OWNER),
    );

    const afterPrivate = await read(STRANGER);
    expect(afterPrivate.climbs.map((climb) => climb.uuid)).not.toContain(publicWall.climbUuid);
    // The count has to move with the page, or it promises rows the page withholds.
    expect(afterPrivate.totalCount).toBe(0);

    // The owner still sees their own.
    expect((await read(OWNER)).climbs.map((climb) => climb.uuid)).not.toContain(publicWall.climbUuid);
  });

  it('retracts already-fanned-out feed rows when a wall goes private', async () => {
    // `feed_items` is a MATERIALISED fan-out served without a second look at the
    // wall, so the read gates alone would leave "private" meaning "private to
    // people who were not following you at the time".
    const publicWall = await wallWithAClimb({ isPublic: true });
    await db.execute(sql`
      INSERT INTO feed_items (recipient_id, actor_id, type, entity_type, entity_id, created_at)
      VALUES (${STRANGER}, ${OWNER}, 'climb', 'climb', ${publicWall.climbUuid}, now())
    `);
    const tickUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, climb_uuid, board_type, angle, status, climbed_at, created_at, updated_at)
      VALUES (${tickUuid}, ${OWNER}, ${publicWall.climbUuid}, 'spray', 40, 'send', now(), now(), now())
    `);
    await db.execute(sql`
      INSERT INTO feed_items (recipient_id, actor_id, type, entity_type, entity_id, created_at)
      VALUES (${STRANGER}, ${OWNER}, 'ascent', 'tick', ${tickUuid}, now())
    `);

    const feedCount = async () => {
      const [{ n }] = (await db.execute(
        sql`SELECT count(*)::int AS n FROM feed_items WHERE recipient_id = ${STRANGER}`,
      )) as unknown as Array<{ n: number }>;
      return n;
    };
    expect(await feedCount()).toBe(2);

    await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: publicWall.wall.uuid, isPublic: false } },
      ctxFor(OWNER),
    );
    // Both shapes go: `climb.created` files under 'climb', `ascent.logged' under 'tick'.
    expect(await feedCount()).toBe(0);
  });

  it('retracts feed rows when a wall is deleted', async () => {
    const publicWall = await wallWithAClimb({ isPublic: true });
    await db.execute(sql`
      INSERT INTO feed_items (recipient_id, actor_id, type, entity_type, entity_id, created_at)
      VALUES (${STRANGER}, ${OWNER}, 'climb', 'climb', ${publicWall.climbUuid}, now())
    `);

    await sprayWallMutations.deleteSprayWall({}, { uuid: publicWall.wall.uuid }, ctxFor(OWNER));

    const [{ n }] = (await db.execute(
      sql`SELECT count(*)::int AS n FROM feed_items WHERE recipient_id = ${STRANGER}`,
    )) as unknown as Array<{ n: number }>;
    expect(n).toBe(0);
  });

  it('leaves the feed alone when a wall merely becomes UNLISTED', async () => {
    // Unlisted is still shared — the share link works — so there is nothing to
    // retract. Guards the guard: a purge on every update would pass the two tests
    // above for the wrong reason.
    const publicWall = await wallWithAClimb({ isPublic: true });
    await db.execute(sql`
      INSERT INTO feed_items (recipient_id, actor_id, type, entity_type, entity_id, created_at)
      VALUES (${STRANGER}, ${OWNER}, 'climb', 'climb', ${publicWall.climbUuid}, now())
    `);

    await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: publicWall.wall.uuid, isUnlisted: true } },
      ctxFor(OWNER),
    );

    const [{ n }] = (await db.execute(
      sql`SELECT count(*)::int AS n FROM feed_items WHERE recipient_id = ${STRANGER}`,
    )) as unknown as Array<{ n: number }>;
    expect(n).toBe(1);
  });

  it('does not announce a climb on a wall that was made private before the save', async () => {
    // The OUTCOME, not the race: this flips privacy before the resolver runs, so it
    // would pass on the pre-transaction read too. The race itself — a flip landing
    // between the resolve and the emit — is pinned in spray-wall-write-locks.test.ts,
    // where the mechanism can be observed directly; a DB-level interleave here would
    // be flaky about the window it is trying to hit.
    const publicWall = await wallWithAClimb({ isPublic: true });
    publishedEvents.length = 0;

    await db.execute(sql`UPDATE user_boards SET is_public = false WHERE uuid = ${publicWall.wall.uuid}`);

    const saved = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: publicWall.wall.layoutId,
          name: 'Saved as it went private',
          isDraft: false,
          // A different hold set: the wall already carries one climb, and the
          // per-wall duplicate gate would reject an identical one.
          frames: framesFor([publicWall.holdIds[0], publicWall.holdIds[1]]),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    expect(saved.uuid).toBeTruthy();
    expect(publishedEvents.filter((event) => event.type === 'climb.created')).toHaveLength(0);
  });

  it('withholds a private wall\u2019s stats from a retained uuid', async () => {
    // The stats row carries the SETTER GRADE and fa_username, and spray seeds it at
    // creation — so a uuid kept from while the wall was public would keep reading
    // them after access was revoked.
    const publicWall = await wallWithAClimb({ isPublic: true });

    const anglesFor = async (viewer: string | null) =>
      (await climbQueries.climbStatsForAngles(
        {},
        { boardName: 'spray', climbUuid: publicWall.climbUuid },
        ctxFor(viewer),
      )) as Array<{ angle: number }>;
    const batchFor = async (viewer: string | null) =>
      (await climbQueries.climbStatsForClimbs(
        {},
        { boardName: 'spray', climbUuids: [publicWall.climbUuid] },
        ctxFor(viewer),
      )) as Array<unknown>;

    expect((await anglesFor(STRANGER)).length).toBeGreaterThan(0);
    expect((await batchFor(STRANGER)).length).toBeGreaterThan(0);

    await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: publicWall.wall.uuid, isPublic: false } },
      ctxFor(OWNER),
    );

    // Empty, not an error — the wall's existence stays unobservable.
    expect(await anglesFor(STRANGER)).toEqual([]);
    expect(await batchFor(STRANGER)).toEqual([]);
    expect(await anglesFor(null)).toEqual([]);

    // The owner still reads their own.
    expect((await anglesFor(OWNER)).length).toBeGreaterThan(0);
  });

  it('withholds every OTHER stats reader from a retained uuid too', async () => {
    // The by-uuid readers of `board_climb_stats` the class audit turned up: the
    // per-angle `climbStatsHistory`, and the outlier analysis behind
    // `climbCommunityStatus` — both unauthenticated, both taking a bare uuid.
    //
    // `boardseshGrade` / `boardseshGradesForAngles` carry the same predicate and are
    // NOT exercised here: they LEFT JOIN `board_climb_embeddings`, which the test
    // database image does not carry, and `board_climb_grades` has no spray rows to
    // begin with (the nightly model runs over CROWD_MEAN_BOARDS only). Their gate
    // closes a latent gap rather than a live leak.
    const wall = await wallWithAClimb({ isPublic: true });

    // Three angles with ten-plus ascents each: `analyzeGradeOutlier` needs two
    // qualifying neighbours before it answers at all.
    for (const angle of [30, 40, 50]) {
      await db.execute(sql`
        INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, ascensionist_count)
        VALUES ('spray', ${wall.climbUuid}, ${angle}, ${angle === 40 ? 21 : 14}, 12)
        ON CONFLICT (board_type, climb_uuid, angle) DO UPDATE
          SET display_difficulty = EXCLUDED.display_difficulty, ascensionist_count = EXCLUDED.ascensionist_count
      `);
    }

    const history = async (viewer: string | null) =>
      (await climbQueries.climbStatsHistory(
        {},
        { boardName: 'spray', climbUuid: wall.climbUuid },
        ctxFor(viewer),
      )) as unknown[];
    const outlier = async (viewer: string | null) =>
      (
        (await socialProposalQueries.climbCommunityStatus(
          {},
          { climbUuid: wall.climbUuid, boardType: 'spray', angle: 40 },
          ctxFor(viewer),
        )) as { outlierAnalysis: unknown }
      ).outlierAnalysis;

    // Public: every one of them answers.
    expect((await history(STRANGER)).length).toBeGreaterThan(0);
    expect(await outlier(null)).not.toBeNull();

    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.wall.uuid, isPublic: false } }, ctxFor(OWNER));

    // Private: nothing, for a stranger or an anonymous caller — and no error, so
    // the wall's existence stays unobservable.
    expect(await history(STRANGER)).toEqual([]);
    expect(await history(null)).toEqual([]);
    expect(await outlier(null)).toBeNull();

    // …and the owner still reads their own wall.
    expect((await history(OWNER)).length).toBeGreaterThan(0);
  });

  it('refuses a climb-stats subscription on a wall the caller cannot see', async () => {
    // The channel key IS `boardType:layoutId`, and a spray layout id comes out of a
    // sequence — so this was a live feed of a private wall's climb uuids, ascent
    // counts and setter grades to anyone who walked the sequence.
    const wall = await wallWithAClimb();
    const subscribe = async (viewer: string) =>
      climbStatsSubscriptions.climbStatsUpdated.subscribe({}, { boardType: 'spray', layoutId: wall.wall.layoutId }, {
        ...ctxFor(viewer),
        connectionId: `conn-${viewer}`,
      } as never);

    await expect(subscribe(STRANGER)).rejects.toThrow(/not found/i);

    const owned = await subscribe(OWNER);
    expect(owned).toBeDefined();
    await owned.return();
  });

  it('smart playlists count and paginate on visible refs only', async () => {
    // `selectSmartClimbRefs` applies LIMIT/OFFSET and `countSmartClimbRefs` counts,
    // both before the hydrate step that used to be the only filter — so a private
    // wall's ticks consumed page slots and inflated the count for other viewers.
    const privateWall = await wallWithAClimb();
    const publicWall = await wallWithAClimb({ isPublic: true });
    for (const climbUuid of [privateWall.climbUuid, publicWall.climbUuid]) {
      await db.execute(sql`
        INSERT INTO boardsesh_ticks (uuid, user_id, climb_uuid, board_type, angle, status, quality, climbed_at, created_at, updated_at)
        VALUES (${uuidv4()}, ${OWNER}, ${climbUuid}, 'spray', 40, 'send', 5, now(), now(), now())
      `);
    }

    const read = async (viewer: string | null) =>
      (await smartPlaylist(
        {},
        { input: { type: 'FIVE_STARS', userId: OWNER, page: 0, pageSize: 50 } },
        ctxFor(viewer),
      )) as { climbs: Array<{ uuid: string }>; totalCount: number };

    const asStranger = await read(STRANGER);
    expect(asStranger.climbs.map((climb) => climb.uuid)).toEqual([publicWall.climbUuid]);
    // The count has to agree with the page, or it promises a row the page withholds.
    expect(asStranger.totalCount).toBe(1);

    const asOwner = await read(OWNER);
    expect(asOwner.climbs).toHaveLength(2);
    expect(asOwner.totalCount).toBe(2);
  });

  it('retains a missing-climb tick in its author’s logbook, excluding enriched feeds', async () => {
    const orphanUuid = 'ORPHANTICKCLIMBUUID0000000000001';
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, climb_uuid, board_type, angle, status, climbed_at, created_at, updated_at)
      VALUES (${uuidv4()}, ${OWNER}, ${orphanUuid}, 'kilter', 40, 'send', now(), now(), now())
    `);

    const [{ day }] = (await db.execute(sql`SELECT to_char(now(), 'YYYY-MM-DD') AS day`)) as unknown as Array<{
      day: string;
    }>;

    const detail = (await sessionFeedQueries.sessionDetail(
      {},
      { sessionId: `daily:${OWNER}:${day}` },
      ctxFor(OWNER),
    )) as { ticks?: Array<{ climbUuid?: string }> } | null;
    expect((detail?.ticks ?? []).map((tick) => tick.climbUuid)).not.toContain(orphanUuid);
    const ownTicks = await tickQueries.userTicks({}, { userId: OWNER, boardType: 'kilter' }, ctxFor(OWNER));
    expect(ownTicks).toEqual(expect.arrayContaining([expect.objectContaining({ climbUuid: orphanUuid })]));

    const global = (await socialFeedQueries.globalAscentsFeed(
      {},
      { input: { limit: 50, offset: 0 } },
      ctxFor(null),
    )) as { items: Array<{ climbUuid?: string }> };
    expect(global.items.map((item) => item.climbUuid)).not.toContain(orphanUuid);
  });

  it('lets a GYM MEMBER read a gym wall\u2019s climbs', async () => {
    // The rule is owner / gym member / public, so a gym's spray wall has to work
    // for the gym — otherwise the fix has broken the product.
    const { wall, climbUuid } = await wallWithAClimb();
    const gymUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO gyms (uuid, name, slug, owner_id, is_public, created_at, updated_at)
      VALUES (${gymUuid}, 'Gate Gym', ${gymUuid}, ${OWNER}, true, now(), now())
    `);
    const [gym] = (await db.execute(sql`SELECT id FROM gyms WHERE uuid = ${gymUuid}`)) as unknown as Array<{
      id: number;
    }>;
    await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${wall.uuid}`);
    await db.execute(sql`
      INSERT INTO gym_members (gym_id, user_id, role, created_at)
      VALUES (${gym.id}, ${GYM_EDITOR}, 'member', now())
    `);

    const asMember = (await climbQueries.searchClimbs(
      {},
      { input: searchInputFor(wall.layoutId, wall.sizeId) },
      ctxFor(GYM_EDITOR),
    )) as { _cachedClimbs?: unknown[] };
    expect(asMember._cachedClimbs).toBeUndefined();

    expect(
      await climbQueries.climb(
        {},
        {
          boardName: 'spray',
          layoutId: wall.layoutId,
          sizeId: wall.sizeId,
          setIds: '1',
          angle: 40,
          climbUuid,
        },
        ctxFor(GYM_EDITOR),
      ),
    ).not.toBeNull();
  });
});

describe('a published generation is immutable', () => {
  it.each(['publishedPhoto'])(
    'turns a correction to an inherited hold into a removal plus a new hold (%s)',
    async () => {
      // `spray_wall_holds` is the geometry every climb on the published wall renders
      // from. Editing an inherited hold in place would move it under all of them —
      // before this draft is published, and even if it never is.
      const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
      const inherited = holdIds[0];

      const [before] = (await db.execute(sql`
      SELECT cx, cy, r FROM spray_wall_holds
      WHERE wall_id = (SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId}) AND hold_id = ${inherited}
    `)) as unknown as Array<{ cx: number; cy: number; r: number }>;

      // A hold edit on the published photo: the only draft a published wall takes.
      const draft = await openHoldEditDraft(wall.uuid, versionId);

      const written = (await sprayWallMutations.upsertSprayWallHolds(
        {},
        {
          input: {
            wallUuid: wall.uuid,
            versionId: draft.id,
            holds: [{ id: inherited, cx: before.cx + 37, cy: before.cy + 41, r: before.r + 3 }],
          },
        },
        ctxFor(OWNER),
      )) as Array<{ id: number; cx: number; cy: number; movedFromHoldId: number | null; installedVersion: number }>;

      // The caller gets the SUCCESSOR, not the id it sent — the id it sent is history
      // as of this draft.
      expect(written).toHaveLength(1);
      expect(written[0].id).not.toBe(inherited);
      expect(written[0].cx).toBe(before.cx + 37);
      expect(written[0].movedFromHoldId).toBe(inherited);
      expect(written[0].installedVersion).toBe(2);

      // The ORIGINAL row is untouched apart from being stamped removed at the draft.
      const [original] = (await db.execute(sql`
      SELECT cx, cy, r, removed_version_id FROM spray_wall_holds
      WHERE wall_id = (SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId}) AND hold_id = ${inherited}
    `)) as unknown as Array<{ cx: number; cy: number; r: number; removed_version_id: number | null }>;
      expect(original.cx).toBe(before.cx);
      expect(original.cy).toBe(before.cy);
      expect(original.r).toBe(before.r);
      expect(Number(original.removed_version_id)).toBe(Number(draft.id));

      // And the PUBLISHED wall still renders the old geometry, because version 1 is
      // what climbers are looking at until the draft publishes.
      const published = (await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
        versionNumber: number;
        holds: Array<{ id: number; cx: number }>;
      };
      expect(published.versionNumber).toBe(1);
      expect(published.holds.find((hold) => hold.id === inherited)!.cx).toBe(before.cx);
      expect(published.holds.map((hold) => hold.id)).not.toContain(written[0].id);
    },
  );

  it('edits a hold the SAME draft drew, in place', async () => {
    // Guards the guard: a rule that superseded everything would make the editor
    // allocate a new id every time somebody nudged a hold they had just placed.
    const wall = await createWall(OWNER);
    const photoId = registerUploadedPhoto(wall.uuid);
    const draft = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId, anchors: ANCHORS } },
      ctxFor(OWNER),
    )) as { id: string };

    const [drawn] = (await sprayWallMutations.upsertSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: draft.id, holds: [{ cx: 100, cy: 100, r: 20 }] } },
      ctxFor(OWNER),
    )) as Array<{ id: number }>;

    const [nudged] = (await sprayWallMutations.upsertSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: draft.id, holds: [{ id: drawn.id, cx: 140, cy: 150, r: 22 }] } },
      ctxFor(OWNER),
    )) as Array<{ id: number; cx: number; cy: number }>;

    expect(nudged.id).toBe(drawn.id);
    expect(nudged.cx).toBe(140);

    // One row, not two: no supersede happened.
    const [{ holds }] = (await db.execute(
      sql`SELECT count(*)::int AS holds FROM spray_wall_holds
          WHERE wall_id = (SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId})`,
    )) as unknown as Array<{ holds: number }>;
    expect(holds).toBe(1);

    // And the catalogue centre moved with it.
    const [hole] = (await db.execute(
      sql`SELECT x, y FROM board_holes WHERE board_type = 'spray' AND id = ${drawn.id}`,
    )) as unknown as Array<{ x: number; y: number }>;
    expect([hole.x, hole.y]).toEqual([140, 150]);
  });
});

describe('publishing re-materialises climb integrity', () => {
  it.each(['publishedPhoto'])('sets missing_hold_count on every DRAFT climb that lost a hold (%s)', async () => {
    // A publish is the moment a removal becomes real. Only draft climbs can be on
    // the wall when one lands: a published climb locks the holds. Without the
    // recompute a draft that just lost a hold reads 0 everywhere.
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);

    const saveClimbOn = async (name: string, holds: number[]) =>
      (await climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name,
            isDraft: true,
            frames: framesFor(holds),
            angle: 40,
            userGrade: '6b/V4',
          },
        },
        ctxFor(OWNER),
      )) as { uuid: string };

    // Two draft climbs share the doomed hold; a third avoids it.
    const first = await saveClimbOn('Shares the doomed hold', [holdIds[0], holdIds[1]]);
    const second = await saveClimbOn('Also shares it', [holdIds[1], holdIds[2]]);
    const untouched = await saveClimbOn('Avoids it', [holdIds[0], holdIds[2]]);

    const missingFor = async (uuid: string) => {
      const [row] = (await db.execute(
        sql`SELECT missing_hold_count FROM board_climbs WHERE uuid = ${uuid}`,
      )) as unknown as Array<{ missing_hold_count: number | null }>;
      return row.missing_hold_count;
    };

    expect(await missingFor(first.uuid)).toBe(0);

    const reset = await openHoldEditDraft(wall.uuid, versionId);
    await sprayWallMutations.removeSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: reset.id, holdIds: [holdIds[1]] } },
      ctxFor(OWNER),
    );

    // Still a DRAFT: the removal has not happened as far as anyone is concerned.
    expect(await missingFor(first.uuid)).toBe(0);
    expect(await missingFor(second.uuid)).toBe(0);

    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: reset.id } }, ctxFor(OWNER));

    expect(await missingFor(first.uuid)).toBe(1);
    expect(await missingFor(second.uuid)).toBe(1);
    expect(await missingFor(untouched.uuid)).toBe(0);
  });

  it('counts nothing for a removal an ABANDONED draft made', async () => {
    // The recompute carries the same landed-version bound `aliveHolds` does, or
    // starting a hold edit and walking away would badge every climb on the wall as
    // broken and the number would never come back on its own.
    const { wall, holdIds } = await createPublishedWall(OWNER);
    const climb = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Untouched by an abandoned draft',
          // A draft: a published climb would lock the holds, and the publish below
          // is a hold edit.
          isDraft: true,
          frames: framesFor([holdIds[0], holdIds[1]]),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    // Draft v2 removes a hold and is never published. Built by hand — see
    // `abandonedDraftRow`.
    const abandonedId = await abandonedDraftRow(wall.layoutId, 2);
    await db.execute(sql`
      UPDATE spray_wall_holds SET removed_version_id = ${abandonedId}
      WHERE wall_id = (SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId}) AND hold_id = ${holdIds[0]}
    `);

    // Draft v3 removes nothing and publishes, which runs the recompute. Built by
    // hand for the same reason as v2 above.
    const realId = await abandonedDraftRow(wall.layoutId, 3);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: realId } }, ctxFor(OWNER));

    const [row] = (await db.execute(
      sql`SELECT missing_hold_count FROM board_climbs WHERE uuid = ${climb.uuid}`,
    )) as unknown as Array<{ missing_hold_count: number | null }>;
    expect(row.missing_hold_count).toBe(0);
  });
});

describe('updateSprayWall', () => {
  it('shares a private wall, which is the only way one ever becomes visible', async () => {
    const { wall } = await createPublishedWall(OWNER);
    expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))).toBeNull();

    await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: wall.uuid, isUnlisted: true, name: 'The Shed', description: 'Low and mean' } },
      ctxFor(OWNER),
    );

    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))) as {
      board: { name: string; description: string | null; isUnlisted: boolean };
    } | null;
    expect(read?.board.name).toBe('The Shed');
    expect(read?.board.description).toBe('Low and mean');
    expect(read?.board.isUnlisted).toBe(true);

    // A rename reaches the catalogue rows too, or they drift from the wall forever.
    const [layout] = (await db.execute(
      sql`SELECT name, is_listed FROM board_layouts WHERE board_type = 'spray' AND id = ${wall.layoutId}`,
    )) as unknown as Array<{ name: string; is_listed: boolean }>;
    expect(layout.name).toBe('The Shed');
    // …and nothing here makes a wall listable.
    expect(layout.is_listed).toBe(false);
  });

  it('refuses an angle change once a version is published', async () => {
    // Stats are keyed by angle: every tick already recorded sits at the old one, so
    // moving it would orphan the wall's whole history.
    const { wall } = await createPublishedWall(OWNER);
    await expect(
      sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, angle: 25 } }, ctxFor(OWNER)),
    ).rejects.toThrow(/cannot change/i);
  });

  it('allows an angle change while nothing is published yet', async () => {
    const wall = await createWall(OWNER);
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, angle: 25 } }, ctxFor(OWNER));
    const [board] = (await db.execute(
      sql`SELECT angle FROM user_boards WHERE uuid = ${wall.uuid}`,
    )) as unknown as Array<{ angle: number }>;
    expect(Number(board.angle)).toBe(25);
  });

  it('refuses a stranger, and refuses an empty update', async () => {
    const { wall } = await createPublishedWall(OWNER);
    await expect(
      sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(STRANGER)),
    ).rejects.toThrow(/not authorized/i);
    await expect(sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid } }, ctxFor(OWNER))).rejects.toThrow(
      /Nothing to update/i,
    );
  });

  it('accepts the retired climbEditPolicy from anyone who can edit the wall, and ignores it', async () => {
    const { wall } = await createPublishedWall(OWNER, { climbEditPolicy: 'COLLABORATORS' });
    const gymUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO gyms (uuid, name, slug, owner_id, is_public, created_at, updated_at)
      VALUES (${gymUuid}, 'Spray Gym', ${gymUuid}, ${OWNER}, true, now(), now())
    `);
    const [gym] = (await db.execute(sql`SELECT id FROM gyms WHERE uuid = ${gymUuid}`)) as unknown as Array<{
      id: number;
    }>;
    await db.execute(sql`
      INSERT INTO gym_members (gym_id, user_id, role, created_at)
      VALUES (${gym.id}, ${STRANGER}, 'admin', now())
    `);
    await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${wall.uuid}`);

    // No owner-only refusal any more: a gym admin's older app gets its wall back.
    for (const editor of [STRANGER, OWNER]) {
      await expect(
        sprayWallMutations.updateSprayWall(
          {},
          { input: { uuid: wall.uuid, climbEditPolicy: 'COLLABORATORS' } },
          ctxFor(editor),
        ),
      ).resolves.toMatchObject({ climbEditPolicy: 'SETTER', viewerCanEditClimbs: false });
    }
    const [stored] = (await db.execute(
      sql`SELECT climb_edit_policy FROM spray_walls WHERE layout_id = ${wall.layoutId}`,
    )) as unknown as Array<{ climb_edit_policy: string }>;
    expect(stored.climb_edit_policy).toBe('setter');
  });
});

describe('setSprayWallRenderSettings', () => {
  /** A full, valid Aura knob bundle — the shape mobile's settings screen writes. */
  const AURA_LOOK = {
    mode: 'aura',
    boardsesh: {
      glowFalloff: 'plateau',
      glowReach: 1.4,
      plateauShare: 0.5,
      veil: 'custom',
      veilOpacity: 0.45,
      markStyle: 'glow-fill',
      fillOpacity: 0.6,
      softDisc: false,
      smallHoldBoost: true,
      ledDots: true,
      roleGlyphs: false,
      thumbnailStyle: 'fill',
      holdShape: 'silhouette',
    },
  } as const;

  type WallWithLook = { renderSettings: unknown };

  const setLook = (uuid: string, renderSettings: unknown, userId: string) =>
    sprayWallMutations.setSprayWallRenderSettings(
      {},
      { input: { uuid, renderSettings } },
      ctxFor(userId),
    ) as Promise<WallWithLook>;

  it('reads null on a wall that never stored a look', async () => {
    const { wall } = await createPublishedWall(OWNER);
    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as WallWithLook;
    expect(read.renderSettings).toBeNull();
  });

  it('lets the owner store a look, and returns it through every wall read', async () => {
    const { wall } = await createPublishedWall(OWNER);

    const returned = await setLook(wall.uuid, AURA_LOOK, OWNER);
    expect(returned.renderSettings).toEqual(AURA_LOOK);

    const byUuid = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as WallWithLook;
    expect(byUuid.renderSettings).toEqual(AURA_LOOK);

    const byLayout = (await sprayWallQueries.sprayWallByLayout(
      {},
      { layoutId: wall.layoutId },
      ctxFor(OWNER),
    )) as WallWithLook;
    expect(byLayout.renderSettings).toEqual(AURA_LOOK);

    const renderData = (await sprayWallQueries.sprayWallRenderData(
      {},
      { uuid: wall.uuid, version: 1 },
      ctxFor(OWNER),
    )) as { wall: WallWithLook };
    expect(renderData.wall.renderSettings).toEqual(AURA_LOOK);
  });

  it('lets the owner clear the look with null', async () => {
    const { wall } = await createPublishedWall(OWNER);
    await setLook(wall.uuid, AURA_LOOK, OWNER);

    const cleared = await setLook(wall.uuid, null, OWNER);
    expect(cleared.renderSettings).toBeNull();

    const [row] = (await db.execute(
      sql`SELECT render_settings FROM spray_walls WHERE layout_id = ${wall.layoutId}`,
    )) as unknown as Array<{ render_settings: unknown }>;
    expect(row.render_settings).toBeNull();
  });

  it('lets a gym ADMIN store a look — the same edit gate as updateSprayWall', async () => {
    const { wall } = await createPublishedWall(OWNER);
    const gymUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO gyms (uuid, name, slug, owner_id, is_public, created_at, updated_at)
      VALUES (${gymUuid}, 'Spray Gym', ${gymUuid}, ${OWNER}, true, now(), now())
    `);
    const [gym] = (await db.execute(sql`SELECT id FROM gyms WHERE uuid = ${gymUuid}`)) as unknown as Array<{
      id: number;
    }>;
    await db.execute(sql`
      INSERT INTO gym_members (gym_id, user_id, role, created_at)
      VALUES (${gym.id}, ${STRANGER}, 'admin', now()), (${gym.id}, ${GYM_EDITOR}, 'editor', now())
    `);
    await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${wall.uuid}`);

    const classicLook = { ...AURA_LOOK, mode: 'classic' };
    const returned = await setLook(wall.uuid, classicLook, STRANGER);
    expect(returned.renderSettings).toEqual(classicLook);

    // A gym editor can edit the gym's page, not its walls.
    await expect(setLook(wall.uuid, AURA_LOOK, GYM_EDITOR)).rejects.toThrow(/not authorized/i);
  });

  it('refuses a stranger and leaves the stored look alone', async () => {
    const { wall } = await createPublishedWall(OWNER, { isPublic: true });
    await setLook(wall.uuid, AURA_LOOK, OWNER);

    await expect(setLook(wall.uuid, null, OUTSIDER)).rejects.toThrow(/not authorized/i);

    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as WallWithLook;
    expect(read.renderSettings).toEqual(AURA_LOOK);
  });

  it('refuses an anonymous caller', async () => {
    const { wall } = await createPublishedWall(OWNER);
    await expect(
      sprayWallMutations.setSprayWallRenderSettings(
        {},
        { input: { uuid: wall.uuid, renderSettings: AURA_LOOK } },
        ctxFor(null),
      ),
    ).rejects.toThrow(/Authentication required/);
  });

  it('hands the look to any climber who can see the wall, not only its owner', async () => {
    // Every viewer on 'default' draws the wall in it, so it must reach them.
    const { wall } = await createPublishedWall(OWNER, { isPublic: true });
    await setLook(wall.uuid, AURA_LOOK, OWNER);

    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))) as WallWithLook;
    expect(read.renderSettings).toEqual(AURA_LOOK);
  });

  it('refuses mode \'default\' — a wall default of "use the default" points at itself', async () => {
    const { wall } = await createPublishedWall(OWNER);
    await expect(setLook(wall.uuid, { ...AURA_LOOK, mode: 'default' }, OWNER)).rejects.toThrow(/mode/);
  });

  it('accepts an option this backend does not know yet, because the app ships ahead of it', async () => {
    // The app's own default spray look is `markStyle: 'outline'`, which reaches
    // the app on the native train before this backend's board-look knows it.
    const { wall } = await createPublishedWall(OWNER);
    const ahead = { ...AURA_LOOK, boardsesh: { ...AURA_LOOK.boardsesh, markStyle: 'outline-v2' } };

    await setLook(wall.uuid, ahead, OWNER);

    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as WallWithLook;
    expect(read.renderSettings).toEqual(ahead);
  });

  it('refuses an out-of-bounds knob, a malformed option, a missing field and an unknown key', async () => {
    const { wall } = await createPublishedWall(OWNER);
    const withKnob = (patch: Record<string, unknown>) => ({
      ...AURA_LOOK,
      boardsesh: { ...AURA_LOOK.boardsesh, ...patch },
    });

    await expect(setLook(wall.uuid, withKnob({ glowReach: 99 }), OWNER)).rejects.toThrow(/glowReach/);
    await expect(setLook(wall.uuid, withKnob({ fillOpacity: 0.1 }), OWNER)).rejects.toThrow(/fillOpacity/);
    await expect(setLook(wall.uuid, withKnob({ veil: 'Blinding Light' }), OWNER)).rejects.toThrow(/veil/);
    await expect(setLook(wall.uuid, withKnob({ markStyle: 'x'.repeat(33) }), OWNER)).rejects.toThrow(/markStyle/);
    await expect(setLook(wall.uuid, withKnob({ holdShape: 7 }), OWNER)).rejects.toThrow(/holdShape/);
    await expect(setLook(wall.uuid, withKnob({ sparkle: true }), OWNER)).rejects.toThrow(/sparkle/);

    const { holdShape: _dropped, ...missingHoldShape } = AURA_LOOK.boardsesh;
    await expect(setLook(wall.uuid, { ...AURA_LOOK, boardsesh: missingHoldShape }, OWNER)).rejects.toThrow(/holdShape/);

    // Nothing above reached the row.
    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as WallWithLook;
    expect(read.renderSettings).toBeNull();
  });
});

describe('the wall angle is fixed', () => {
  it('refuses a climb at an angle the wall is not set at', async () => {
    // Nothing downstream would complain — `board_climbs.angle` takes what it is
    // given — it would just scatter the wall's climbs across angles the wall has
    // never been at, where search (exact angle) would never show them again.
    const { wall, holdIds } = await createPublishedWall(OWNER);
    await expect(
      climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name: 'Wrong angle',
            isDraft: false,
            frames: framesFor(holdIds),
            angle: 25,
            userGrade: '6b/V4',
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/set at 40°/i);

    const [{ climbs }] = (await db.execute(
      sql`SELECT count(*)::int AS climbs FROM board_climbs WHERE board_type = 'spray'`,
    )) as unknown as Array<{ climbs: number }>;
    expect(climbs).toBe(0);
  });

  it('refuses an EDIT that moves a climb off the wall angle', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);
    const saved = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Right angle',
          isDraft: false,
          frames: framesFor(holdIds),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    await expect(
      climbMutations.updateClimb({}, { input: { uuid: saved.uuid, boardType: 'spray', angle: 30 } }, ctxFor(OWNER)),
    ).rejects.toThrow(/set at 40°/i);
  });
});

describe('publishing a draft that was created without a grade', () => {
  it('takes an older app\u2019s grade on updateClimb as the provisional grade', async () => {
    // An older app sends the setter's grade with the publish; it is seeded unstamped
    // so the first graded send replaces it (#5971).
    const { wall, holdIds } = await createPublishedWall(OWNER);
    const draft = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Graded at publish',
          isDraft: true,
          frames: framesFor(holdIds),
          angle: 40,
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    await expect(
      climbMutations.updateClimb(
        {},
        { input: { uuid: draft.uuid, boardType: 'spray', isDraft: false, userGrade: '6b/V4' } },
        ctxFor(OWNER),
      ),
    ).resolves.toMatchObject({ isDraft: false });

    const [stats] = (await db.execute(sql`
      SELECT display_difficulty, difficulty_average FROM board_climb_stats WHERE climb_uuid = ${draft.uuid}
    `)) as unknown as Array<{ display_difficulty: number; difficulty_average: number }>;
    expect(stats.display_difficulty).toBe(18);
    expect(stats.difficulty_average).toBe(18);
  });

  it('refuses a grade the scale does not know, at publish time', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);
    const draft = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Nonsense at publish',
          isDraft: true,
          frames: framesFor(holdIds),
          angle: 40,
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    await expect(
      climbMutations.updateClimb(
        {},
        { input: { uuid: draft.uuid, boardType: 'spray', isDraft: false, userGrade: 'V99' } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/not a grade/i);
  });
});

describe('the alive-holds check on a metadata-only edit', () => {
  it('validates the STORED holds, so it is not vacuous', async () => {
    // The check reads `board_climb_holds`, and `saveClimb` writes those rows for
    // every spray climb — not gated on a frames change — so a metadata-only edit
    // still has holds to validate. If those rows were ever conditional, this test
    // would pass while the check did nothing.
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    // A draft, so the wall's holds are still free to edit below.
    const saved = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Has stored holds',
          isDraft: true,
          frames: framesFor(holdIds),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    const [{ stored }] = (await db.execute(sql`
      SELECT count(*)::int AS stored FROM board_climb_holds
      WHERE board_type = 'spray' AND climb_uuid = ${saved.uuid}
    `)) as unknown as Array<{ stored: number }>;
    expect(stored).toBe(holdIds.length);

    // Take one of its holds off the wall for real.
    const edit = await openHoldEditDraft(wall.uuid, versionId);
    await sprayWallMutations.removeSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: edit.id, holdIds: [holdIds[0]] } },
      ctxFor(OWNER),
    );
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: edit.id } }, ctxFor(OWNER));

    // A pure RENAME — no frames in the input at all — is still refused, because the
    // climb it would save is one nobody can do.
    await expect(
      climbMutations.updateClimb(
        {},
        { input: { uuid: saved.uuid, boardType: 'spray', name: 'Renamed' } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/not on this wall/i);
  });
});

describe('one draft at a time, and the states a version may move between', () => {
  it('refuses a second draft while one is open, naming it', async () => {
    // Two drafts can each mark the SAME inherited hold removed, and
    // `removed_version_id` is one column — the second write wins, so publishing the
    // first no longer removes the hold and a climb that lost it reads intact.
    const { wall, versionId } = await createPublishedWall(OWNER);
    const draft = await openHoldEditDraft(wall.uuid, versionId);

    await expect(openHoldEditDraft(wall.uuid, versionId)).rejects.toThrow(
      new RegExp(`already has an unfinished photo \\(version ${draft.number}\\)`, 'i'),
    );

    // Publishing it is one way out…
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: draft.id } }, ctxFor(OWNER));
    await expect(openHoldEditDraft(wall.uuid, draft.id)).resolves.toMatchObject({ number: 3 });
  });

  it('discards a draft, restoring what it had marked removed and dropping what it drew', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    const draft = await openHoldEditDraft(wall.uuid, versionId);

    const [drawn] = (await sprayWallMutations.upsertSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: draft.id, holds: [{ cx: 400, cy: 300, r: 20 }] } },
      ctxFor(OWNER),
    )) as Array<{ id: number }>;
    await sprayWallMutations.removeSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: draft.id, holdIds: [holdIds[0]] } },
      ctxFor(OWNER),
    );

    expect(
      await sprayWallMutations.discardSprayWallVersion({}, { input: { versionId: draft.id } }, ctxFor(OWNER)),
    ).toBe(true);

    // The version row is gone — DELETED, not marked. `superseded` would make
    // `aliveHolds` treat it as landed and its work would take effect.
    const [{ versions }] = (await db.execute(sql`
      SELECT count(*)::int AS versions FROM spray_wall_versions
      WHERE wall_id = (SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId})
    `)) as unknown as Array<{ versions: number }>;
    expect(versions).toBe(1);

    // Its removal is un-marked and its addition is gone, catalogue rows included.
    const rows = (await db.execute(sql`
      SELECT hold_id, removed_version_id FROM spray_wall_holds
      WHERE wall_id = (SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId}) ORDER BY hold_id
    `)) as unknown as Array<{ hold_id: number; removed_version_id: number | null }>;
    expect(rows.map((row) => row.hold_id)).toEqual([...holdIds].sort((a, b) => a - b));
    expect(rows.every((row) => row.removed_version_id === null)).toBe(true);

    const [{ placements }] = (await db.execute(
      sql`SELECT count(*)::int AS placements FROM board_placements WHERE board_type = 'spray' AND id = ${drawn.id}`,
    )) as unknown as Array<{ placements: number }>;
    expect(placements).toBe(0);

    // …and a new draft is allowed again.
    await expect(openHoldEditDraft(wall.uuid, versionId)).resolves.toMatchObject({ status: 'DRAFT' });
  });

  it('clears the canonical frame when the only, never-published version is discarded', async () => {
    // `createSprayWallVersion` treats a non-null `reference_width` as "the frame is
    // already decided, inherit it". Leaving the discarded draft's frame behind means
    // the NEXT version 1 is mapped against a photo that no longer exists — and a
    // replacement of a different size puts every hold drawn on it in the wrong
    // place, forever, because the frame is inherited from then on.
    const wall = await createWall(OWNER);
    const firstPhoto = registerUploadedPhoto(wall.uuid, { width: 1200, height: 900 });
    const draft = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId: firstPhoto, anchors: ANCHORS } },
      ctxFor(OWNER),
    )) as { id: string };

    const frame = async () => {
      const [row] = (await db.execute(sql`
        SELECT reference_width, reference_height FROM spray_walls WHERE layout_id = ${wall.layoutId}
      `)) as unknown as Array<{ reference_width: number | null; reference_height: number | null }>;
      return row;
    };
    expect(await frame()).toEqual({ reference_width: 800, reference_height: 620 });

    await sprayWallMutations.discardSprayWallVersion({}, { input: { versionId: draft.id } }, ctxFor(OWNER));
    expect(await frame()).toEqual({ reference_width: null, reference_height: null });

    // …and the catalogue mirrors of it.
    const [size] = (await db.execute(sql`
      SELECT edge_right, edge_top FROM board_product_sizes WHERE board_type = 'spray' AND id = ${wall.sizeId}
    `)) as unknown as Array<{ edge_right: number | null; edge_top: number | null }>;
    expect(size).toEqual({ edge_right: null, edge_top: null });
    const [join] = (await db.execute(sql`
      SELECT image_filename FROM board_product_sizes_layouts_sets WHERE board_type = 'spray' AND id = ${wall.layoutId}
    `)) as unknown as Array<{ image_filename: string | null }>;
    expect(join.image_filename).toBeNull();

    // The replacement photo — a different size — now DEFINES the frame instead of
    // inheriting the discarded one.
    const replacementPhoto = registerUploadedPhoto(wall.uuid, { width: 2000, height: 1000 });
    await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId: replacementPhoto } },
      ctxFor(OWNER),
    );
    expect(await frame()).toEqual({ reference_width: 2000, reference_height: 1000 });
  });

  it('keeps the frame when a LATER draft is discarded', async () => {
    // Guards the guard: a published generation's holds live in that frame, so
    // discarding a later draft must not move it.
    const { wall, versionId } = await createPublishedWall(OWNER);
    const reset = await openHoldEditDraft(wall.uuid, versionId);

    await sprayWallMutations.discardSprayWallVersion({}, { input: { versionId: reset.id } }, ctxFor(OWNER));

    const [row] = (await db.execute(sql`
      SELECT reference_width, reference_height FROM spray_walls WHERE layout_id = ${wall.layoutId}
    `)) as unknown as Array<{ reference_width: number | null; reference_height: number | null }>;
    expect(row).toEqual({ reference_width: 800, reference_height: 620 });
  });

  it('refuses to discard a PUBLISHED version, and refuses a stranger', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER);
    await expect(
      sprayWallMutations.discardSprayWallVersion({}, { input: { versionId } }, ctxFor(OWNER)),
    ).rejects.toThrow(/already published/i);

    const draft = await openHoldEditDraft(wall.uuid, versionId);
    await expect(
      sprayWallMutations.discardSprayWallVersion({}, { input: { versionId: draft.id } }, ctxFor(STRANGER)),
    ).rejects.toThrow(/not authorized/i);
  });

  it('rejects every transition the state machine does not allow', async () => {
    // draft → published (publish) · draft → deleted (discard) · published →
    // superseded (a later publish). Everything else is refused; this enumerates the
    // "everything else".
    const { wall, versionId: publishedId } = await createPublishedWall(OWNER);

    // published → edited
    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId: publishedId, holds: [{ cx: 9, cy: 9, r: 9 }] } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/already published/i);

    // published → removed-from
    await expect(
      sprayWallMutations.removeSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId: publishedId, holdIds: [1] } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/already published/i);

    // published → published again
    await expect(
      sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: publishedId } }, ctxFor(OWNER)),
    ).rejects.toThrow(/already published/i);

    // published → discarded
    await expect(
      sprayWallMutations.discardSprayWallVersion({}, { input: { versionId: publishedId } }, ctxFor(OWNER)),
    ).rejects.toThrow(/already published/i);

    // …and a SUPERSEDED version is just as closed. Publish a second generation so
    // the first becomes superseded.
    const second = await openHoldEditDraft(wall.uuid, publishedId);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: second.id } }, ctxFor(OWNER));

    const [superseded] = (await db.execute(
      sql`SELECT status FROM spray_wall_versions WHERE id = ${publishedId}`,
    )) as unknown as Array<{ status: string }>;
    expect(superseded.status).toBe('superseded');

    await expect(
      sprayWallMutations.discardSprayWallVersion({}, { input: { versionId: publishedId } }, ctxFor(OWNER)),
    ).rejects.toThrow(/already published/i);
    await expect(
      sprayWallMutations.upsertSprayWallHolds(
        {},
        { input: { wallUuid: wall.uuid, versionId: publishedId, holds: [{ cx: 9, cy: 9, r: 9 }] } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/already published/i);
  });

  it('refuses to publish a version older than the published generation', async () => {
    // Would walk `current_version_id` backwards, and every hold read is bounded by
    // the published version NUMBER — so the wall would silently revert and climbs
    // set since would point at holds that are no longer alive. The one-draft rule
    // makes this unreachable; the guard is the invariant, not a consequence.
    const { wall } = await createPublishedWall(OWNER);
    // A hold-edit draft (the published photo), so the retired-reset refusal does
    // not answer first, numbered below the published version.
    const staleId = await abandonedDraftRow(wall.layoutId, 0);

    await expect(
      sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: staleId } }, ctxFor(OWNER)),
    ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_PUBLISH_BACKWARDS' } });
  });
});

describe('a spray climb is a single frame', () => {
  it('refuses a multi-frame climb on create and on edit', async () => {
    // `multiFrameClimbs: false`, and nothing downstream enforces it — the duplicate
    // gate only fires for one frame, so a multi-frame spray climb would skip the
    // per-wall duplicate check entirely.
    const { wall, holdIds } = await createPublishedWall(OWNER);
    const twoFrames = `${framesFor([holdIds[0]])},${framesFor([holdIds[1]])}`;

    await expect(
      climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name: 'A sequence',
            isDraft: false,
            frames: twoFrames,
            framesCount: 2,
            angle: 40,
            userGrade: '6b/V4',
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/single frame/i);

    // …and a frames string carrying two frames is refused even when the count lies.
    await expect(
      climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name: 'A lying sequence',
            isDraft: false,
            frames: twoFrames,
            framesCount: 1,
            angle: 40,
            userGrade: '6b/V4',
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/single frame/i);

    const saved = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'One frame',
          isDraft: false,
          frames: framesFor(holdIds),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

    await expect(
      climbMutations.updateClimb(
        {},
        { input: { uuid: saved.uuid, boardType: 'spray', frames: twoFrames, framesCount: 2 } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/single frame/i);
  });
});

describe('playlists paginate on what the viewer may actually see', () => {
  it('does not short a page or inflate a count with a private wall\u2019s climb', async () => {
    // The all-boards path filtered inaccessible spray climbs only at the hydrate
    // step, AFTER offset/limit — so a page came back short and the count promised
    // rows the caller could never reach.
    const privateWall = await wallWithAClimb();
    const publicWall = await wallWithAClimb({ isPublic: true });

    const playlistUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO playlists (uuid, name, board_type, is_public, created_at, updated_at)
      VALUES (${playlistUuid}, 'Mixed', 'spray', true, now(), now())
    `);
    const [{ id: playlistId }] = (await db.execute(
      sql`SELECT id FROM playlists WHERE uuid = ${playlistUuid}`,
    )) as unknown as Array<{ id: string }>;
    await db.execute(sql`
      INSERT INTO playlist_ownership (playlist_id, user_id, role, created_at)
      VALUES (${playlistId}, ${OWNER}, 'owner', now())
    `);
    await db.execute(sql`
      INSERT INTO playlist_climbs (playlist_id, climb_uuid, angle, position, added_at, updated_at)
      VALUES (${playlistId}, ${privateWall.climbUuid}, 40, 1, now(), now()),
             (${playlistId}, ${publicWall.climbUuid}, 40, 2, now(), now())
    `);

    const read = async (viewer: string | null) =>
      (await playlistQueries.playlistClimbs(
        {},
        { input: { playlistId: playlistUuid, page: 0, pageSize: 20 } },
        ctxFor(viewer),
      )) as { climbs: Array<{ uuid: string }>; totalCount: number };

    // A stranger sees only the public wall's climb, and the COUNT agrees with the
    // page — that agreement is the whole point.
    const asStranger = await read(STRANGER);
    expect(asStranger.climbs.map((climb) => climb.uuid)).toEqual([publicWall.climbUuid]);
    expect(asStranger.totalCount).toBe(1);

    // The owner sees both.
    const asOwner = await read(OWNER);
    expect(asOwner.climbs).toHaveLength(2);
    expect(asOwner.totalCount).toBe(2);
  });
});

/**
 * SW-14: who a wall is shared with, and what that does to the PHOTOGRAPH.
 *
 * Visibility on a spray wall is not an ordinary board flag. Going public copies
 * the wall photo out of the private bucket into the world-readable one, and going
 * private again has to undo that — delete the object AND retract the climbs
 * already fanned out to feeds. Every test here is about one half of that pair
 * actually happening, because either half alone is a leak or a dead link.
 */
describe('sharing a wall: public promotion, demotion and gym listing', () => {
  /** A gym owned by `OWNER`, with `member` joined at `role`. */
  async function gymWith(member: string, role: 'admin' | 'editor' | 'member'): Promise<{ uuid: string; id: number }> {
    const gymUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO gyms (uuid, name, slug, owner_id, is_public, created_at, updated_at)
      VALUES (${gymUuid}, 'Spray Gym', ${gymUuid}, ${OWNER}, true, now(), now())
    `);
    const [gym] = (await db.execute(sql`SELECT id FROM gyms WHERE uuid = ${gymUuid}`)) as unknown as Array<{
      id: number;
    }>;
    await db.execute(sql`
      INSERT INTO gym_members (gym_id, user_id, role, created_at)
      VALUES (${gym.id}, ${member}, ${role}, now())
    `);
    return { uuid: gymUuid, id: Number(gym.id) };
  }

  const publicPhotoKeyOf = async (layoutId: number): Promise<string | null> => {
    const [row] = (await db.execute(
      sql`SELECT public_photo_key FROM spray_walls WHERE layout_id = ${layoutId}`,
    )) as unknown as Array<{ public_photo_key: string | null }>;
    return row?.public_photo_key ?? null;
  };

  it.each(['followers', 'invite_only', 'only_me'] as const)(
    'keeps %s privacy when an old app submits public or unlisted flags',
    async (audience) => {
      const { wall } = await createPublishedWall(OWNER);
      await updateSprayResourcePrivacy(
        wall.uuid,
        { audience, locationAudience: 'members', inheritFollowers: false },
        ctxFor(OWNER),
      );
      const { copyObjectBetweenBuckets } = await import('../storage/s3');
      vi.mocked(copyObjectBetweenBuckets).mockClear();

      for (const isUnlisted of [false, true]) {
        const updated = (await sprayWallMutations.updateSprayWall(
          {},
          { input: { uuid: wall.uuid, name: 'Renamed from an old app', isPublic: true, isUnlisted } },
          ctxFor(OWNER),
        )) as { publicPhotoUrl: string | null };
        expect(updated.publicPhotoUrl).toBeNull();
      }

      const [policy] = await db.select().from(resourcePrivacy).where(eq(resourcePrivacy.resourceId, wall.uuid));
      expect(policy).toMatchObject({ audience, locationAudience: 'members', inheritFollowers: false });
      const [board] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
      expect(board).toMatchObject({
        name: 'Renamed from an old app',
        isPublic: false,
        isUnlisted: false,
        hideLocation: true,
      });
      expect(copyObjectBetweenBuckets).not.toHaveBeenCalled();
      expect(publicBucketObjects.size).toBe(0);
      expect(await publicPhotoKeyOf(wall.layoutId)).toBeNull();
    },
  );

  it('keeps followers when an old app echoes unchanged private flags during a rename', async () => {
    const { wall } = await createPublishedWall(OWNER);
    await updateSprayResourcePrivacy(
      wall.uuid,
      { audience: 'followers', locationAudience: 'members', inheritFollowers: true },
      ctxFor(OWNER),
    );
    await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: wall.uuid, name: 'Still shared with followers', isPublic: false, isUnlisted: false } },
      ctxFor(OWNER),
    );
    const [policy] = await db.select().from(resourcePrivacy).where(eq(resourcePrivacy.resourceId, wall.uuid));
    expect(policy).toMatchObject({ audience: 'followers', locationAudience: 'members', inheritFollowers: true });
  });

  it('allows an explicit privacy control to publish a protected wall and its photo', async () => {
    const { wall } = await createPublishedWall(OWNER);
    await updateSprayResourcePrivacy(
      wall.uuid,
      { audience: 'only_me', locationAudience: 'only_me', inheritFollowers: false },
      ctxFor(OWNER),
    );
    await updateSprayResourcePrivacy(
      wall.uuid,
      { audience: 'public', locationAudience: 'members', inheritFollowers: false },
      ctxFor(OWNER),
    );
    const [policy] = await db.select().from(resourcePrivacy).where(eq(resourcePrivacy.resourceId, wall.uuid));
    expect(policy).toMatchObject({ audience: 'public', locationAudience: 'members' });
    const publicKey = await publicPhotoKeyOf(wall.layoutId);
    expect(publicKey).not.toBeNull();
    expect(publicBucketObjects.has(publicKey!)).toBe(true);
  });

  it('discards a staged public photo when privacy becomes restricted during the copy', async () => {
    const { wall } = await createPublishedWall(OWNER);
    const { copyObjectBetweenBuckets } = await import('../storage/s3');
    let stagedKey: string | null = null;
    vi.mocked(copyObjectBetweenBuckets).mockImplementationOnce(
      async (_source, sourceKey, _destination, destinationKey) => {
        await updateSprayResourcePrivacy(
          wall.uuid,
          { audience: 'only_me', locationAudience: 'only_me', inheritFollowers: false },
          ctxFor(OWNER),
        );
        publicBucketObjects.set(destinationKey, sourceKey);
        stagedKey = destinationKey;
        return { key: destinationKey };
      },
    );

    const updated = (await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: wall.uuid, name: 'Rename survives the race', isPublic: true } },
      ctxFor(OWNER),
    )) as { publicPhotoUrl: string | null };
    const [policy] = await db.select().from(resourcePrivacy).where(eq(resourcePrivacy.resourceId, wall.uuid));
    expect(policy).toMatchObject({ audience: 'only_me', locationAudience: 'only_me' });
    const [board] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
    expect(board).toMatchObject({
      name: 'Rename survives the race',
      isPublic: false,
      isUnlisted: false,
      hideLocation: true,
    });
    expect(updated.publicPhotoUrl).toBeNull();
    expect(await publicPhotoKeyOf(wall.layoutId)).toBeNull();
    expect(stagedKey).not.toBeNull();
    expect(deletedPublicKeys).toContain(stagedKey);
    expect(publicBucketObjects.size).toBe(0);
  });

  it('copies the photo into the public bucket on promotion and serves a stable URL', async () => {
    const { wall } = await createPublishedWall(OWNER);

    // Private: nothing is in the public bucket and there is no stable URL at all.
    expect(publicBucketObjects.size).toBe(0);

    const promoted = (await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: wall.uuid, isPublic: true } },
      ctxFor(OWNER),
    )) as { publicPhotoUrl: string | null };

    expect(publicBucketObjects.size).toBe(1);
    const [publicKey] = [...publicBucketObjects.keys()];
    // 128 random bits, NOT derived from the wall uuid: a demotion has to be a
    // real one, and a guessable key would survive it in every cache.
    expect(publicKey).toMatch(new RegExp(`^spray-walls/${wall.uuid}/[0-9a-f]{32}\\.jpg$`));
    expect(await publicPhotoKeyOf(wall.layoutId)).toBe(publicKey);
    expect(promoted.publicPhotoUrl).toBe(`https://media.example/${publicKey}`);
  });

  it('keeps legacy public/private/public switches working without a modern policy', async () => {
    const { wall } = await createPublishedWall(OWNER);
    for (const isPublic of [true, false, true]) {
      const updated = (await sprayWallMutations.updateSprayWall(
        {},
        { input: { uuid: wall.uuid, isPublic } },
        ctxFor(OWNER),
      )) as { publicPhotoUrl: string | null };
      expect(updated.publicPhotoUrl !== null).toBe(isPublic);
      expect(publicBucketObjects.size).toBe(isPublic ? 1 : 0);
    }
    expect(await db.select().from(resourcePrivacy).where(eq(resourcePrivacy.resourceId, wall.uuid))).toEqual([]);
  });

  it('deletes the public copy — and retracts the feed — when the wall goes private again', async () => {
    const { wall } = await createPublishedWall(OWNER);
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));
    const publicKey = await publicPhotoKeyOf(wall.layoutId);
    expect(publicKey).not.toBeNull();

    // A climb fanned out to a follower while the wall was public.
    const saved = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Was public for a while',
          isDraft: false,
          frames: framesFor([1, 2, 3]),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    )) as { uuid: string };
    await db.execute(sql`
      INSERT INTO feed_items (recipient_id, actor_id, type, entity_type, entity_id, created_at)
      VALUES (${STRANGER}, ${OWNER}, 'climb', 'climb', ${saved.uuid}, now())
    `);

    // The purge matches on (board_type, layout_id) through `board_climbs`, so a
    // climb that did not land there would make the feed assertion below pass or
    // fail for a reason that has nothing to do with the purge.
    const [{ n: climbRows }] = (await db.execute(sql`
      SELECT count(*)::int AS n FROM board_climbs
      WHERE board_type = 'spray' AND layout_id = ${wall.layoutId} AND uuid = ${saved.uuid}
    `)) as unknown as Array<{ n: number }>;
    expect(climbRows).toBe(1);

    const demoted = (await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: wall.uuid, isPublic: false } },
      ctxFor(OWNER),
    )) as { publicPhotoUrl: string | null };

    // The object is gone, the row has forgotten the key, and the field stops answering.
    expect(deletedPublicKeys).toContain(publicKey);
    expect(publicBucketObjects.size).toBe(0);
    expect(await publicPhotoKeyOf(wall.layoutId)).toBeNull();
    expect(demoted.publicPhotoUrl).toBeNull();

    // The feed rows written while it was public go with it. Scoped to THIS
    // climb's uuid rather than to the recipient: `feed_items` is not in the
    // per-test TRUNCATE list, so an earlier test's row — orphaned when its climb
    // went with `board_climbs` — is still sitting in the table for STRANGER, and
    // counting the recipient would measure that instead of this purge.
    const [{ n }] = (await db.execute(
      sql`SELECT count(*)::int AS n FROM feed_items WHERE entity_id = ${saved.uuid}`,
    )) as unknown as Array<{ n: number }>;
    expect(n).toBe(0);
  });

  it('stops answering publicPhotoUrl the moment the wall is not public, whatever the row holds', async () => {
    // The field re-asserts `board.isPublic` rather than trusting the key: the two
    // are written together, but this is what a web page and a crawler read, so it
    // states the rule itself. Proven by putting the pair OUT of step by hand —
    // exactly the row a half-applied demotion would leave.
    const { wall } = await createPublishedWall(OWNER);
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));
    expect(
      ((await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as { publicPhotoUrl: string | null })
        .publicPhotoUrl,
    ).toMatch(/^https:\/\/media\.example\//);

    // The flag goes private while the key stays behind.
    await db.execute(sql`UPDATE user_boards SET is_public = false WHERE uuid = ${wall.uuid}`);
    expect(await publicPhotoKeyOf(wall.layoutId)).not.toBeNull();

    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
      publicPhotoUrl: string | null;
    };
    expect(read.publicPhotoUrl).toBeNull();
  });

  it('leaves the public copy alone when the wall merely becomes unlisted', async () => {
    // Guards the guard: a copy or a delete on every update would make the two
    // tests above pass for the wrong reason.
    const { wall } = await createPublishedWall(OWNER);
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));
    const publicKey = await publicPhotoKeyOf(wall.layoutId);

    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isUnlisted: true } }, ctxFor(OWNER));

    expect(deletedPublicKeys).toHaveLength(0);
    expect(await publicPhotoKeyOf(wall.layoutId)).toBe(publicKey);
  });

  it('re-copies the public photo when a later version publishes', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER);
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));
    const firstKey = await publicPhotoKeyOf(wall.layoutId);
    const [published] = (await db.execute(
      sql`SELECT photo_key FROM spray_wall_versions WHERE id = ${versionId}`,
    )) as unknown as Array<{ photo_key: string }>;

    const secondVersion = await openHoldEditDraft(wall.uuid, versionId);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: secondVersion.id } }, ctxFor(OWNER));

    const secondKey = await publicPhotoKeyOf(wall.layoutId);
    // A new key over the version climbers now see, and the old object swept.
    expect(secondKey).not.toBe(firstKey);
    expect(publicBucketObjects.get(secondKey!)).toBe(published.photo_key);
    expect(deletedPublicKeys).toContain(firstKey);
  });

  /**
   * Publish a second photo on `wall` and hand back the destination key the copy
   * into `media` used, having run `duringTheCopy` in the middle of that copy.
   *
   * The races `refreshPublicWallPhoto` guards are only reachable from inside the
   * copy: it runs AFTER the publish transaction has committed and released the wall
   * lock, so a demotion or a newer publish can commit while the object is still in
   * flight. `copyObjectBetweenBuckets` is already a stub here, so the stub IS the
   * window — nothing else in the harness can express "this committed while the
   * bytes were moving".
   */
  async function publishSecondPhotoWhile(
    wall: CreatedWall,
    duringTheCopy: () => Promise<void>,
  ): Promise<string | undefined> {
    const storage = await import('../storage/s3');
    let attemptedKey: string | undefined;
    vi.mocked(storage.copyObjectBetweenBuckets).mockImplementationOnce(
      async (_source, sourceKey, _destination, destinationKey) => {
        await duringTheCopy();
        attemptedKey = destinationKey;
        publicBucketObjects.set(destinationKey, sourceKey);
        return { key: destinationKey };
      },
    );

    // A hold edit on the published photo: the only later version a live wall takes.
    const read = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
      currentVersion: { id: string };
    };
    const version = await openHoldEditDraft(wall.uuid, read.currentVersion.id);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: version.id } }, ctxFor(OWNER));
    return attemptedKey;
  }

  it('drops the new copy rather than re-point a wall that went private mid-copy', async () => {
    // The dangerous half of the race: the refresh write used to be unconditional,
    // so a demotion committing while the copy was in flight got a fresh
    // world-readable object AND a live `publicPhotoUrl` put back on a wall that is
    // now private. Not an orphan — a leak.
    const { wall } = await createPublishedWall(OWNER);
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));

    const attemptedKey = await publishSecondPhotoWhile(wall, async () => {
      await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: false } }, ctxFor(OWNER));
    });

    expect(attemptedKey).toBeDefined();
    // The demotion's own bookkeeping stands, and the refresh wrote nothing over it.
    expect(await publicPhotoKeyOf(wall.layoutId)).toBeNull();
    // And the copy it had already made is gone from the bucket, not left behind.
    expect(deletedPublicKeys).toContain(attemptedKey);
    expect(publicBucketObjects.has(attemptedKey!)).toBe(false);
    expect(
      (
        (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
          publicPhotoUrl: string | null;
        }
      ).publicPhotoUrl,
    ).toBeNull();
  });

  it("drops the new copy rather than overwrite a newer publish's photo", async () => {
    // Two publishes overtaking each other: the copy takes as long as the photo is
    // big, so an older one can finish last. The statement is keyed on the version
    // it was started for, so the late finisher writes nothing.
    const { wall } = await createPublishedWall(OWNER);
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));
    const firstKey = await publicPhotoKeyOf(wall.layoutId);

    const attemptedKey = await publishSecondPhotoWhile(wall, async () => {
      // The wall's published pointer moves to a newer version row while this copy
      // is in flight. By hand, because the API serialises publishes on the wall
      // lock and this is the state the lock cannot prevent — the refresh runs
      // outside it.
      const newerVersionId = await abandonedDraftRow(wall.layoutId, 99);
      await db.execute(sql`
        UPDATE spray_walls SET current_version_id = ${newerVersionId} WHERE layout_id = ${wall.layoutId}
      `);
    });

    expect(attemptedKey).toBeDefined();
    // The row still points at the photo the newer generation left, not at this one.
    expect(await publicPhotoKeyOf(wall.layoutId)).toBe(firstKey);
    expect(deletedPublicKeys).toContain(attemptedKey);
    expect(publicBucketObjects.has(attemptedKey!)).toBe(false);
  });

  it('clears the key and deletes the public copy when the wall is deleted', async () => {
    // Soft-deleting the rows stops Boardsesh serving `publicPhotoUrl` and does
    // nothing whatever about the object, so without this the photograph of a
    // deleted wall keeps answering for anyone who kept the URL.
    const { wall } = await createPublishedWall(OWNER);
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));
    const publicKey = await publicPhotoKeyOf(wall.layoutId);
    expect(publicKey).not.toBeNull();

    await sprayWallMutations.deleteSprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER));

    expect(await publicPhotoKeyOf(wall.layoutId)).toBeNull();
    expect(deletedPublicKeys).toContain(publicKey);
    expect(publicBucketObjects.size).toBe(0);
  });

  it('generic picker deletion tombstones the wall and removes its feed and public photo', async () => {
    const { wall, climbUuid } = await wallWithAClimb({ isPublic: true });
    const publicKey = await publicPhotoKeyOf(wall.layoutId);
    expect(publicKey).not.toBeNull();
    await db.insert(feedItems).values({
      recipientId: STRANGER,
      actorId: OWNER,
      type: 'new_climb',
      entityType: 'climb',
      entityId: climbUuid,
    });

    // Cleanup reuses layout IDs, so historical tombstones may match this scope.
    const previousTombstones = await db
      .select()
      .from(syncDeletions)
      .where(
        and(
          eq(syncDeletions.tableName, 'spray_walls'),
          eq(syncDeletions.recordId, String(wall.layoutId)),
          eq(syncDeletions.userId, OWNER),
        ),
      );
    expect(await socialBoardMutations.deleteBoard({}, { boardUuid: wall.uuid }, ctxFor(OWNER))).toBe(true);

    const [deletedWall] = await db.select().from(sprayWalls).where(eq(sprayWalls.layoutId, wall.layoutId));
    const [deletedBoard] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
    expect(deletedWall.deletedAt).not.toBeNull();
    expect(deletedBoard.deletedAt).toEqual(deletedWall.deletedAt);
    expect(deletedBoard.syncFrozenAt).toEqual(deletedWall.deletedAt);
    expect(deletedWall.publicPhotoKey).toBeNull();
    expect(deletedPublicKeys).toContain(publicKey);
    expect(publicBucketObjects.size).toBe(0);
    expect(await db.select().from(feedItems).where(eq(feedItems.entityId, climbUuid))).toHaveLength(0);
    expect(
      await db
        .select()
        .from(syncDeletions)
        .where(
          and(
            eq(syncDeletions.tableName, 'spray_walls'),
            eq(syncDeletions.recordId, String(wall.layoutId)),
            eq(syncDeletions.userId, OWNER),
          ),
        ),
    ).toHaveLength(previousTombstones.length + 1);
    expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))).toBeNull();
  });

  it("refuses a linked gym admin deleting a climber's public spray wall", async () => {
    // A climber's wall at the gym is theirs: staff take it off the listing
    // (detachBoardFromGym) instead of deleting it.
    const { wall } = await createPublishedWall(OWNER, { isPublic: true });
    const gym = await gymWith(STRANGER, 'admin');
    await db.update(userBoards).set({ gymId: gym.id }).where(eq(userBoards.uuid, wall.uuid));

    await expect(socialBoardMutations.deleteBoard({}, { boardUuid: wall.uuid }, ctxFor(STRANGER))).rejects.toThrow(
      'Not authorized to delete this board',
    );
    await expect(sprayWallMutations.deleteSprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))).rejects.toThrow(
      'Not authorized to delete this board',
    );
    const [stillLive] = await db.select().from(sprayWalls).where(eq(sprayWalls.layoutId, wall.layoutId));
    expect(stillLive.deletedAt).toBeNull();
    expect(deletedPublicKeys).toHaveLength(0);
  });

  it.each(['deleteBoard', 'deleteSprayWall'] as const)(
    'lets a global admin %s a public spray wall, with the cleanup and a moderation record',
    async (mutation) => {
      const { wall } = await createPublishedWall(OWNER, { isPublic: true });
      await db.insert(communityRoles).values({ userId: OUTSIDER, role: 'admin', boardType: null });
      const publicKey = await publicPhotoKeyOf(wall.layoutId);
      expect(publicKey).not.toBeNull();

      const deleted =
        mutation === 'deleteBoard'
          ? await socialBoardMutations.deleteBoard({}, { boardUuid: wall.uuid }, ctxFor(OUTSIDER))
          : await sprayWallMutations.deleteSprayWall({}, { uuid: wall.uuid }, ctxFor(OUTSIDER));
      expect(deleted).toBe(true);
      const [deletedWall] = await db.select().from(sprayWalls).where(eq(sprayWalls.layoutId, wall.layoutId));
      const [deletedBoard] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
      expect(deletedWall.deletedAt).toBeInstanceOf(Date);
      expect(deletedBoard.deletedAt).toEqual(deletedWall.deletedAt);
      expect(deletedBoard.syncFrozenAt).toEqual(deletedWall.deletedAt);
      expect(deletedWall.publicPhotoKey).toBeNull();
      expect(deletedPublicKeys).toContain(publicKey);
      const events = await db
        .select()
        .from(boardModerationEvents)
        .where(eq(boardModerationEvents.boardId, deletedBoard.id));
      expect(events).toEqual([
        expect.objectContaining({
          actorUserId: OUTSIDER,
          actorRole: 'global_admin',
          action: 'deleted',
          details: { mutation: 'deleteSprayWall' },
        }),
      ]);
    },
  );

  it("does not let a global admin delete a private wall they can't read through deleteSprayWall", async () => {
    // The read check deleteBoard always had: admin status never reveals a
    // private wall by uuid. Before this, the direct mutation skipped it.
    const { wall } = await createPublishedWall(OWNER);
    await db.insert(communityRoles).values({ userId: OUTSIDER, role: 'admin', boardType: null });
    await expect(sprayWallMutations.deleteSprayWall({}, { uuid: wall.uuid }, ctxFor(OUTSIDER))).rejects.toThrow(
      'Board not found',
    );
    const [stillLive] = await db.select().from(sprayWalls).where(eq(sprayWalls.layoutId, wall.layoutId));
    expect(stillLive.deletedAt).toBeNull();
  });

  it('records a gym admin renaming a climber wall as a staff edit, naming the field', async () => {
    const { wall } = await createPublishedWall(OWNER, { isPublic: true });
    const gym = await gymWith(STRANGER, 'admin');
    await db.update(userBoards).set({ gymId: gym.id }).where(eq(userBoards.uuid, wall.uuid));
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, name: 'Staff name' } }, ctxFor(STRANGER));
    // The owner's own edit is not a staff action.
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, name: 'Owner name' } }, ctxFor(OWNER));
    const [board] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
    const events = await db.select().from(boardModerationEvents).where(eq(boardModerationEvents.boardId, board.id));
    expect(events).toEqual([
      expect.objectContaining({
        gymId: gym.id,
        actorUserId: STRANGER,
        actorRole: 'gym_admin',
        action: 'edited_by_staff',
        details: { mutation: 'updateSprayWall', fields: ['name'] },
      }),
    ]);
  });

  it('records a gym admin taking a climber wall off the gym as a removal that holds the creator off', async () => {
    const { wall } = await createPublishedWall(OWNER, { isPublic: true });
    // Somebody else's gym: the wall's creator is not staff there.
    const gymUuid = uuidv4();
    const [gym] = await db
      .insert(gyms)
      .values({ uuid: gymUuid, slug: gymUuid, name: 'Their Gym', ownerId: OUTSIDER, isPublic: true })
      .returning({ id: gyms.id, uuid: gyms.uuid });
    await db.insert(gymMembers).values({ gymId: gym.id, userId: STRANGER, role: 'admin' });
    await db.update(userBoards).set({ gymId: gym.id }).where(eq(userBoards.uuid, wall.uuid));
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, gymUuid: null } }, ctxFor(STRANGER));
    const [board] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
    expect(board.gymId).toBeNull();
    const events = await db.select().from(boardModerationEvents).where(eq(boardModerationEvents.boardId, board.id));
    expect(events).toEqual([
      expect.objectContaining({ gymId: gym.id, actorRole: 'gym_admin', action: 'removed_from_gym' }),
    ]);
    await expect(
      sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, gymUuid: gym.uuid } }, ctxFor(OWNER)),
    ).rejects.toThrow("This gym's staff took this board off their listing");
  });

  it.each(['editor', 'member'] as const)('denies a linked gym %s generic spray deletion', async (role) => {
    const { wall } = await createPublishedWall(OWNER, { isPublic: true });
    const gym = await gymWith(STRANGER, role);
    await db.update(userBoards).set({ gymId: gym.id }).where(eq(userBoards.uuid, wall.uuid));
    await expect(socialBoardMutations.deleteBoard({}, { boardUuid: wall.uuid }, ctxFor(STRANGER))).rejects.toThrow(
      'Not authorized to delete this board',
    );
    const [stillLive] = await db.select().from(sprayWalls).where(eq(sprayWalls.layoutId, wall.layoutId));
    expect(stillLive.deletedAt).toBeNull();
    expect(deletedPublicKeys).toHaveLength(0);
  });

  it('does not let a linked gym admin delete an inaccessible private spray board', async () => {
    const { wall } = await createPublishedWall(OWNER);
    const gym = await gymWith(STRANGER, 'admin');
    await db.update(userBoards).set({ gymId: gym.id }).where(eq(userBoards.uuid, wall.uuid));
    // Refused on authority before the read check: a climber's wall is never
    // the gym's to delete, private or not.
    await expect(socialBoardMutations.deleteBoard({}, { boardUuid: wall.uuid }, ctxFor(STRANGER))).rejects.toThrow(
      'Not authorized to delete this board',
    );
    const [stillLive] = await db.select().from(sprayWalls).where(eq(sprayWalls.layoutId, wall.layoutId));
    expect(stillLive.deletedAt).toBeNull();
  });

  it.each(['unlink', 'demote'] as const)(
    'rechecks generic spray deletion authority after a concurrent %s',
    async (change) => {
      const { wall } = await createPublishedWall(OWNER, { isPublic: true });
      const gym = await gymWith(STRANGER, 'admin');
      // A system-owned wall: the only kind gym authority may delete.
      await insertUser(SYSTEM_BOARD_OWNER_ID);
      await db
        .update(userBoards)
        .set({ gymId: gym.id, ownerId: SYSTEM_BOARD_OWNER_ID })
        .where(eq(userBoards.uuid, wall.uuid));
      const [wallRow] = await db.select().from(sprayWalls).where(eq(sprayWalls.boardUuid, wall.uuid));
      const wallLocked = createBarrier();
      const releaseWrite = createBarrier();
      const writer = db.transaction(async (tx) => {
        await lockWallForWrite(tx, wallRow.id);
        wallLocked.release();
        await releaseWrite.promise;
        if (change === 'unlink') {
          await tx.update(userBoards).set({ gymId: null }).where(eq(userBoards.uuid, wall.uuid));
        } else {
          await tx
            .update(gymMembers)
            .set({ role: 'editor' })
            .where(and(eq(gymMembers.gymId, gym.id), eq(gymMembers.userId, STRANGER)));
        }
      });
      handleLater(writer);
      await wallLocked.promise;
      const deletion = socialBoardMutations.deleteBoard({}, { boardUuid: wall.uuid }, ctxFor(STRANGER));
      handleLater(deletion);
      try {
        await vi.waitFor(
          async () => {
            const [lock] = (await db.execute(sql`
              SELECT EXISTS (
                SELECT 1 FROM pg_locks
                WHERE locktype = 'advisory'
                  AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
                  AND classid = ${SPRAY_WALL_WRITE_LOCK_NAMESPACE}
                  AND objid = ${wallRow.id}
                  AND objsubid = 2
                  AND NOT granted
              ) AS waiting
            `)) as unknown as Array<{ waiting: boolean }>;
            expect(lock.waiting).toBe(true);
          },
          { timeout: 5000 },
        );
      } finally {
        releaseWrite.release();
        await writer;
      }
      await expect(deletion).rejects.toThrow('Not authorized');
      const [stillLive] = await db.select().from(sprayWalls).where(eq(sprayWalls.id, wallRow.id));
      expect(stillLive.deletedAt).toBeNull();
      expect(deletedPublicKeys).toHaveLength(0);
    },
  );

  it('refuses a visibility change from anyone but the wall owner', async () => {
    // A gym ADMIN passes `requireBoardEditAccess` and may edit the gym's wall.
    // Publishing a photograph of it to the open web is still the owner's call.
    const { wall } = await createPublishedWall(OWNER);
    const gym = await gymWith(STRANGER, 'admin');
    await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${wall.uuid}`);

    await expect(
      sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(STRANGER)),
    ).rejects.toThrow(/can change who can see it/i);
    expect(publicBucketObjects.size).toBe(0);

    // `isUnlisted` ALONE, which is the quieter half of the same switch: unlisted
    // on a wall IS the share link, and `viewerCanSeeSprayWall` /
    // `viewerCanWriteSprayClimbs` honour a presented uuid the moment it is set. A
    // guard that watched only `isPublic` would let a gym admin mint a capability
    // over the photograph of somebody's garage without ever making it public.
    await expect(
      sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isUnlisted: true } }, ctxFor(STRANGER)),
    ).rejects.toThrow(/can change who can see it/i);

    const [stillPrivate] = (await db.execute(
      sql`SELECT is_public, is_unlisted FROM user_boards WHERE uuid = ${wall.uuid}`,
    )) as unknown as Array<{ is_public: boolean; is_unlisted: boolean }>;
    expect(stillPrivate.is_public).toBe(false);
    expect(stillPrivate.is_unlisted).toBe(false);
    // And the capability the flip would have minted does not resolve.
    expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OUTSIDER))).toBeNull();

    // And the rest of the mutation still works for them.
    await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: wall.uuid, name: 'Gym renamed it' } },
      ctxFor(STRANGER),
    );
    const [board] = (await db.execute(
      sql`SELECT name FROM user_boards WHERE uuid = ${wall.uuid}`,
    )) as unknown as Array<{ name: string }>;
    expect(board.name).toBe('Gym renamed it');
  });

  describe('the gym wall listing', () => {
    it("shows a gym's private walls to its members and hides them from everyone else", async () => {
      const gym = await gymWith(GYM_EDITOR, 'member');
      const { wall: privateWall } = await createPublishedWall(OWNER);
      await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${privateWall.uuid}`);

      const listFor = async (userId: string | null) =>
        (await sprayWallQueries.gymSprayWalls({}, { gymUuid: gym.uuid }, ctxFor(userId))) as Array<{ uuid: string }>;

      expect((await listFor(GYM_EDITOR)).map((row) => row.uuid)).toEqual([privateWall.uuid]);
      expect((await listFor(OWNER)).map((row) => row.uuid)).toEqual([privateWall.uuid]);
      // A stranger and an anonymous reader — the web gym page's caller — get nothing.
      expect(await listFor(STRANGER)).toEqual([]);
      expect(await listFor(null)).toEqual([]);
    });

    it('lists a public wall to anyone, with the URL the web page renders', async () => {
      const gym = await gymWith(GYM_EDITOR, 'member');
      const { wall } = await createPublishedWall(OWNER);
      await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${wall.uuid}`);
      await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));

      const listed = (await sprayWallQueries.gymSprayWalls({}, { gymUuid: gym.uuid }, ctxFor(null))) as Array<{
        uuid: string;
        publicPhotoUrl: string | null;
      }>;
      expect(listed.map((row) => row.uuid)).toEqual([wall.uuid]);
      expect(listed[0].publicPhotoUrl).toMatch(/^https:\/\/media\.example\/spray-walls\//);
    });

    it('does NOT list an unlisted wall — a listing is enumerable, a share link is not', async () => {
      // `viewerCanSeeSprayWall` would let this through on a uuid lookup, which is
      // the whole point of unlisted. Appearing on a gym page is the one thing
      // unlisted promises not to do.
      const gym = await gymWith(GYM_EDITOR, 'member');
      const { wall } = await createPublishedWall(OWNER, { isUnlisted: true });
      await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${wall.uuid}`);

      expect(await sprayWallQueries.gymSprayWalls({}, { gymUuid: gym.uuid }, ctxFor(STRANGER))).toEqual([]);
      // Still reachable by its uuid for whoever holds the link.
      expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))).not.toBeNull();
    });

    it("lists every one of a gym's private walls to a member", async () => {
      // The membership answer is resolved ONCE for the page and reused per row
      // (it was an N+1 SELECT on `gym_members`, one per wall). The memo is only
      // sound because every row in this listing is attached to the same gym and
      // read by the same viewer, so this pins the semantics it must not change:
      // three private walls in one gym, all three listed to a member, none to a
      // stranger. The query COUNT itself is not asserted — the harness talks to the
      // real `db` client with no per-statement hook, so counting the membership
      // SELECTs would mean either `pg_stat_statements` (not installed) or
      // `pg_stat_user_tables` (flushed on a ~1s timer, so flaky).
      const gym = await gymWith(GYM_EDITOR, 'member');
      const walls = [
        await createPublishedWall(OWNER),
        await createPublishedWall(OWNER),
        await createPublishedWall(OWNER),
      ].map(({ wall }) => wall);
      for (const wall of walls) {
        await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${wall.uuid}`);
      }

      const listed = (await sprayWallQueries.gymSprayWalls({}, { gymUuid: gym.uuid }, ctxFor(GYM_EDITOR))) as Array<{
        uuid: string;
      }>;
      expect(listed.map((row) => row.uuid).sort()).toEqual(walls.map((wall) => wall.uuid).sort());
      expect(await sprayWallQueries.gymSprayWalls({}, { gymUuid: gym.uuid }, ctxFor(STRANGER))).toEqual([]);
    });

    it('answers an unknown gym with an empty list rather than an error', async () => {
      expect(await sprayWallQueries.gymSprayWalls({}, { gymUuid: uuidv4() }, ctxFor(OWNER))).toEqual([]);
    });
  });
});

/**
 * A wall with nothing published yet is not a board anybody can climb on.
 *
 * `is_public` and the first publish are two separate moments: `updateSprayWall`
 * lets an owner make a wall public before it has a photo, and in between the row
 * is a public board with no photo, no holds and no climbs. `createSprayWall` holds
 * a requested visibility until the first publish (#5513) — but the rule cannot rest
 * on one door, so every listing that can return a spray wall carries it, in the
 * WHERE the count and the page share.
 */
describe('a wall with no published version is listed to nobody but its owner', () => {
  /** A public spray wall that has never been published — the state the gate is about. */
  async function unpublishedPublicWall(name: string): Promise<CreatedWall> {
    // Neither `createSprayWall` nor `updateSprayWall` can make this state any more:
    // both hold a requested public visibility until the first publish (#5513). A
    // backend from before that, or a rollback across it, still can, and the gate
    // below must not rest on one door — so the flag is written straight to the row.
    const wall = await createWall(OWNER, { name });
    await db.update(userBoards).set({ isPublic: true }).where(eq(userBoards.uuid, wall.uuid));
    // No version, no publish: `current_version_id` stays NULL.
    const [row] = (await db.execute(
      sql`SELECT current_version_id FROM spray_walls WHERE layout_id = ${wall.layoutId}`,
    )) as unknown as Array<{ current_version_id: number | null }>;
    expect(row.current_version_id).toBeNull();
    return wall;
  }

  it('keeps it out of searchBoards for everyone but the owner', async () => {
    const wall = await unpublishedPublicWall('Half-built garage');

    const search = async (userId: string | null) =>
      (await socialBoardQueries.searchBoards(
        {},
        { input: { query: 'Half-built garage', limit: 20, offset: 0 } },
        ctxFor(userId),
      )) as { boards: Array<{ uuid: string }>; totalCount: number };

    const stranger = await search(STRANGER);
    expect(stranger.boards.map((board) => board.uuid)).not.toContain(wall.uuid);
    // The COUNT moves with the page: a count that still promised the row would
    // render "1 result" over an empty list.
    expect(stranger.totalCount).toBe(0);
    expect((await search(null)).totalCount).toBe(0);

    const owner = await search(OWNER);
    expect(owner.boards.map((board) => board.uuid)).toContain(wall.uuid);
  });

  it("keeps it out of the gym's board list, gym admins included", async () => {
    const wall = await unpublishedPublicWall('Unfinished gym wall');
    const gymUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO gyms (uuid, name, slug, owner_id, is_public, created_at, updated_at)
      VALUES (${gymUuid}, 'Listing Gym', ${gymUuid}, ${STRANGER}, true, now(), now())
    `);
    const [gym] = (await db.execute(sql`SELECT id FROM gyms WHERE uuid = ${gymUuid}`)) as unknown as Array<{
      id: number;
    }>;
    await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${wall.uuid}`);

    const listed = async (userId: string | null) =>
      ((await socialBoardQueries.gymBoards({}, { gymUuid }, ctxFor(userId))) as Array<{ uuid: string }>).map(
        (board) => board.uuid,
      );

    // STRANGER owns the gym, so they see its private rows — and still not this one.
    expect(await listed(STRANGER)).not.toContain(wall.uuid);
    expect(await listed(null)).not.toContain(wall.uuid);
    expect(await listed(OWNER)).toContain(wall.uuid);
  });

  it('keeps it out of the spray-wall listing for the gym too', async () => {
    const wall = await unpublishedPublicWall('Unfinished spray row');
    const gymUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO gyms (uuid, name, slug, owner_id, is_public, created_at, updated_at)
      VALUES (${gymUuid}, 'Spray Listing Gym', ${gymUuid}, ${STRANGER}, true, now(), now())
    `);
    const [gym] = (await db.execute(sql`SELECT id FROM gyms WHERE uuid = ${gymUuid}`)) as unknown as Array<{
      id: number;
    }>;
    await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${wall.uuid}`);

    const listed = async (userId: string | null) =>
      ((await sprayWallQueries.gymSprayWalls({}, { gymUuid }, ctxFor(userId))) as Array<{ uuid: string }>).map(
        (row) => row.uuid,
      );

    expect(await listed(STRANGER)).not.toContain(wall.uuid);
    expect(await listed(null)).not.toContain(wall.uuid);
    expect(await listed(OWNER)).toContain(wall.uuid);
  });

  it('lists a PUBLISHED public wall everywhere — the gate is about the version, not the type', async () => {
    // Guards the guard: a filter that dropped every spray wall would pass the
    // three tests above and quietly delete the feature.
    const { wall } = await createPublishedWall(OWNER, { name: 'Finished wall', isPublic: true });

    const search = (await socialBoardQueries.searchBoards(
      {},
      { input: { query: 'Finished wall', limit: 20, offset: 0 } },
      ctxFor(STRANGER),
    )) as { boards: Array<{ uuid: string }>; totalCount: number };

    expect(search.boards.map((board) => board.uuid)).toContain(wall.uuid);
    expect(search.totalCount).toBe(1);
  });

  it('keeps unfinished walls out of myBoards but available for resuming setup', async () => {
    const wall = await unpublishedPublicWall('Mine, unfinished');
    const listed = async (userId: string, includeUnfinishedSprayWalls = false) =>
      (await socialBoardQueries.myBoards(
        {},
        { input: { limit: 50, offset: 0, includeUnfinishedSprayWalls } },
        ctxFor(userId),
      )) as {
        boards: Array<{ uuid: string }>;
        totalCount: number;
      };

    const owner = await listed(OWNER);
    expect(owner.boards.map((board) => board.uuid)).not.toContain(wall.uuid);
    expect(owner.totalCount).toBe(0);
    // My Boards and Manage opt in, and list it for its owner only.
    const ownerWithImports = await listed(OWNER, true);
    expect(ownerWithImports.boards.map((board) => board.uuid)).toEqual([wall.uuid]);
    expect(ownerWithImports.totalCount).toBe(1);
    const resumable = (await sprayWallQueries.mySprayWalls({}, {}, ctxFor(OWNER))) as Array<{ uuid: string }>;
    expect(resumable.map((draftWall) => draftWall.uuid)).toContain(wall.uuid);

    await db.execute(sql`
      INSERT INTO board_follows (user_id, board_uuid, created_at)
      VALUES (${STRANGER}, ${wall.uuid}, now())
      ON CONFLICT DO NOTHING
    `);
    const follower = await listed(STRANGER);
    expect(follower.boards).toHaveLength(0);
    expect(follower.totalCount).toBe(0);
    const followerWithImports = await listed(STRANGER, true);
    expect(followerWithImports.boards).toHaveLength(0);
    expect(followerWithImports.totalCount).toBe(0);

    const draft = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId: registerUploadedPhoto(wall.uuid), anchors: ANCHORS } },
      ctxFor(OWNER),
    )) as { id: string };
    const versionId = draft.id;
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId } }, ctxFor(OWNER));
    const publishedOwner = await listed(OWNER);
    expect(publishedOwner.boards.map((board) => board.uuid)).toContain(wall.uuid);
    expect(publishedOwner.totalCount).toBe(1);
    expect((await listed(STRANGER)).totalCount).toBe(1);

    await db.execute(sql`UPDATE spray_walls SET hidden_at = now() WHERE board_uuid = ${wall.uuid}`);
    expect((await listed(OWNER)).totalCount).toBe(1);
    expect((await listed(STRANGER)).totalCount).toBe(0);
  });

  it('leaves catalogue boards alone', async () => {
    // The predicate is written as "not a spray wall, OR published, OR yours", so
    // a Kilter board — which has no `spray_walls` row at all — must not be caught
    // by the EXISTS half.
    const boardUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO user_boards (uuid, owner_id, board_type, layout_id, size_id, set_ids, angle, name, slug,
                               is_public, is_unlisted, created_at, updated_at)
      VALUES (${boardUuid}, ${OWNER}, 'kilter', 8, 17, '26,27', 40, 'Rail board', ${'rail-' + boardUuid.slice(0, 8)},
              true, false, now(), now())
    `);

    const search = (await socialBoardQueries.searchBoards(
      {},
      { input: { query: 'Rail board', limit: 20, offset: 0 } },
      ctxFor(STRANGER),
    )) as { boards: Array<{ uuid: string }>; totalCount: number };

    expect(search.boards.map((board) => board.uuid)).toContain(boardUuid);
  });
});

/**
 * `updateBoard` is the ordinary board door, and a wall is an ordinary board row —
 * so every flag `createSprayWall` pins has to be pinned there too, or the flag is
 * only as fixed as the client that last sent it.
 */
describe('updateBoard refuses the fields a wall does not have', () => {
  /** The wall's board row, as `updateBoard` would find it. */
  const boardRow = async (uuid: string) => {
    const [row] = (await db.execute(sql`
      SELECT is_public, is_unlisted, has_leds, is_angle_adjustable, name
      FROM user_boards WHERE uuid = ${uuid}
    `)) as unknown as Array<{
      is_public: boolean;
      is_unlisted: boolean;
      has_leds: boolean;
      is_angle_adjustable: boolean;
      name: string;
    }>;
    return row;
  };

  it('refuses a light kit and an adjustable angle on a spray wall (#5486)', async () => {
    // `has_leds` is the whole of the "no Bluetooth on a wall" contract: set it and
    // the app offers a climber a device scan for a photograph.
    const { wall } = await createPublishedWall(OWNER);

    await expect(
      socialBoardMutations.updateBoard({}, { input: { boardUuid: wall.uuid, hasLeds: true } }, ctxFor(OWNER)),
    ).rejects.toThrow(/no lights/i);

    await expect(
      socialBoardMutations.updateBoard({}, { input: { boardUuid: wall.uuid, isAngleAdjustable: true } }, ctxFor(OWNER)),
    ).rejects.toThrow(/does not adjust/i);

    const row = await boardRow(wall.uuid);
    expect(row.has_leds).toBe(false);
    expect(row.is_angle_adjustable).toBe(false);
  });

  it('refuses a visibility change there, so the wall mutation stays the one door', async () => {
    const { wall } = await createPublishedWall(OWNER);

    await expect(
      socialBoardMutations.updateBoard({}, { input: { boardUuid: wall.uuid, isPublic: true } }, ctxFor(OWNER)),
    ).rejects.toThrow(/on the wall itself/i);
    await expect(
      socialBoardMutations.updateBoard({}, { input: { boardUuid: wall.uuid, isUnlisted: true } }, ctxFor(OWNER)),
    ).rejects.toThrow(/on the wall itself/i);

    const row = await boardRow(wall.uuid);
    expect(row.is_public).toBe(false);
    expect(row.is_unlisted).toBe(false);
  });

  it("still takes a rename that echoes the wall's unchanged flags back", async () => {
    // Guards the guards: all four refuse a CHANGE, not the field's presence. A
    // client that resends the board it was given must not be blocked from
    // renaming it.
    const { wall } = await createPublishedWall(OWNER);

    await socialBoardMutations.updateBoard(
      {},
      {
        input: {
          boardUuid: wall.uuid,
          name: 'Renamed with the flags echoed',
          isPublic: false,
          isUnlisted: false,
          hasLeds: false,
          isAngleAdjustable: false,
        },
      },
      ctxFor(OWNER),
    );

    expect((await boardRow(wall.uuid)).name).toBe('Renamed with the flags echoed');
  });
});

describe('a spray climb\u2019s grade is the climbers\u2019 vote (#5971)', () => {
  /** The stats row for a spray climb at the wall angle. */
  async function statsFor(climbUuid: string) {
    const [row] = (await db.execute(sql`
      SELECT display_difficulty, difficulty_average, tick_graded_at,
             ascensionist_count, boardsesh_ascensionist_count,
             quality_average, quality_normalized, fa_username
      FROM board_climb_stats
      WHERE board_type = 'spray' AND climb_uuid = ${climbUuid} AND angle = 40
    `)) as unknown as Array<{
      display_difficulty: number | null;
      difficulty_average: number | null;
      tick_graded_at: string | null;
      ascensionist_count: number | string;
      boardsesh_ascensionist_count: number | string;
      quality_average: number | string | null;
      quality_normalized: boolean | null;
      fa_username: string | null;
    }>;
    return row;
  }

  const sendTick = (climbUuid: string, viewer: string, difficulty?: number, quality?: number) =>
    tickMutations.saveTick(
      {},
      {
        input: {
          climbUuid,
          boardType: 'spray',
          angle: 40,
          status: 'send',
          attemptCount: 1,
          isMirror: false,
          isBenchmark: false,
          comment: '',
          climbedAt: new Date().toISOString(),
          ...(difficulty == null ? {} : { difficulty }),
          ...(quality == null ? {} : { quality }),
        },
      },
      ctxFor(viewer),
    );

  /** A published spray climb with no grade, set by `setter` on OWNER's public wall. */
  async function ungradedClimb(setter = OWNER) {
    const { wall, holdIds } = await createPublishedWall(OWNER, { isPublic: true });
    const saved = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'Project in the cave',
          isDraft: false,
          frames: framesFor(holdIds),
          angle: 40,
        },
      },
      ctxFor(setter),
    )) as { uuid: string };
    climbWalls.set(saved.uuid, wall);
    return saved.uuid;
  }
  const climbWalls = new Map<string, CreatedWall>();

  const reportGrade = (climbUuid: string, reporter: string, proposedGrade: string) =>
    socialProposalMutations.reportClimb(
      {},
      {
        input: {
          climbUuid,
          boardType: 'spray',
          angle: 40,
          kind: 'grade',
          proposedGrade,
          reason: 'It climbs harder than that',
        },
      },
      ctxFor(reporter),
    ) as Promise<{ status: string; proposal: { status: string } }>;

  it('takes its grade from the first ascent, then from the climbers\u2019 vote', async () => {
    const climbUuid = await ungradedClimb();
    expect((await statsFor(climbUuid)).display_difficulty).toBeNull();

    // The first ascent is a vote of one: its grade is the climb's grade.
    await sendTick(climbUuid, STRANGER, 18);
    const afterFirst = await statsFor(climbUuid);
    expect(Number(afterFirst.display_difficulty)).toBe(18);
    expect(afterFirst.tick_graded_at).not.toBeNull();

    // A second climber moves it to the average of the two votes.
    await sendTick(climbUuid, OWNER, 22);
    expect(Number((await statsFor(climbUuid)).display_difficulty)).toBe(20);
  });

  it('counts one vote per climber: their latest graded send', async () => {
    const climbUuid = await ungradedClimb();
    // STRANGER logs it three times. Only the last grade (22) is their vote, so
    // the climb is (22 + 10) / 2 = 16, not the tick average (10+10+22+10)/4 = 13.
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, climb_uuid, board_type, angle, status, difficulty, climbed_at, created_at, updated_at)
      VALUES (${uuidv4()}, ${STRANGER}, ${climbUuid}, 'spray', 40, 'send', 10, now() - interval '3 days', now(), now()),
             (${uuidv4()}, ${STRANGER}, ${climbUuid}, 'spray', 40, 'send', 10, now() - interval '2 days', now(), now()),
             (${uuidv4()}, ${STRANGER}, ${climbUuid}, 'spray', 40, 'send', 22, now() - interval '1 day', now(), now()),
             (${uuidv4()}, ${OWNER}, ${climbUuid}, 'spray', 40, 'send', 10, now() - interval '1 day', now(), now())
    `);

    await recomputeClimbStatsBulk(db, [{ boardType: 'spray', climbUuid, angle: 40 }]);
    expect(Number((await statsFor(climbUuid)).display_difficulty)).toBe(16);

    // The single-key path, which saveTick runs, agrees.
    await sendTick(climbUuid, OUTSIDER);
    expect(Number((await statsFor(climbUuid)).display_difficulty)).toBe(16);
  });

  it('keeps an older app\u2019s setter grade through an ungraded send, until a graded one replaces it', async () => {
    const { climbUuid } = await wallWithAClimb({ isPublic: true });
    expect((await statsFor(climbUuid)).display_difficulty).toBe(18);

    // An ungraded send is no vote, so the provisional grade stands.
    await sendTick(climbUuid, OWNER, undefined, 5);
    const afterUngraded = await statsFor(climbUuid);
    expect(afterUngraded.display_difficulty).toBe(18);
    expect(afterUngraded.tick_graded_at).toBeNull();

    // The first graded send replaces it: 4a/V0 from one climber is the vote.
    await sendTick(climbUuid, STRANGER, 10, 4);
    const afterGraded = await statsFor(climbUuid);
    expect(Number(afterGraded.display_difficulty)).toBe(10);
    expect(afterGraded.tick_graded_at).not.toBeNull();

    // Everything else the owned leg decides is unchanged: counts, quality, FA.
    expect(Number(afterGraded.boardsesh_ascensionist_count)).toBe(2);
    expect(Number(afterGraded.quality_average)).toBeCloseTo(4.5, 5);
    expect(afterGraded.fa_username).toBe('User ' + OWNER);

    // Once a vote has graded it, the seed is gone: removing the only graded send
    // takes the climb back to ungraded rather than to the old setter grade.
    await db.execute(sql`DELETE FROM boardsesh_ticks WHERE climb_uuid = ${climbUuid} AND difficulty IS NOT NULL`);
    await recomputeClimbStatsBulk(db, [{ boardType: 'spray', climbUuid, angle: 40 }]);
    const afterDelete = await statsFor(climbUuid);
    expect(afterDelete.display_difficulty).toBeNull();
    expect(afterDelete.tick_graded_at).toBeNull();
  });

  it('applies a grade proposal the wall owner files at once, and pins it', async () => {
    const climbUuid = await ungradedClimb(STRANGER);
    await sendTick(climbUuid, STRANGER, 10);
    expect(Number((await statsFor(climbUuid)).display_difficulty)).toBe(10);

    const outcome = await reportGrade(climbUuid, OWNER, '7a/V6');
    expect(outcome.proposal.status).toBe('approved');
    // The read side: lists, search and the play drawer all read this column.
    const pinned = await statsFor(climbUuid);
    expect(Number(pinned.display_difficulty)).toBe(22);
    expect(pinned.tick_graded_at).not.toBeNull();
    const wall = climbWalls.get(climbUuid)!;
    const read = (await climbQueries.climb(
      {},
      { boardName: 'spray', layoutId: wall.layoutId, sizeId: wall.sizeId, setIds: '1', angle: 40, climbUuid },
      ctxFor(OUTSIDER),
    )) as { difficulty: string } | null;
    expect(read?.difficulty).toBe('7a/V6');

    // Pinned: a later vote does not move it.
    await sendTick(climbUuid, OUTSIDER, 10);
    expect(Number((await statsFor(climbUuid)).display_difficulty)).toBe(22);
  });

  it('puts a grade proposal from anyone else, the setter included, to the vote', async () => {
    const climbUuid = await ungradedClimb(STRANGER);
    await sendTick(climbUuid, STRANGER, 10);

    const outcome = await reportGrade(climbUuid, STRANGER, '7a/V6');
    expect(outcome.proposal.status).toBe('open');
    expect(Number((await statsFor(climbUuid)).display_difficulty)).toBe(10);

    // The owner joining it by voting is not filing it: still open.
    const [proposal] = (await db.execute(sql`
      SELECT uuid FROM climb_proposals WHERE climb_uuid = ${climbUuid}
    `)) as unknown as Array<{ uuid: string }>;
    await socialProposalMutations.voteOnProposal(
      {},
      { input: { proposalUuid: proposal.uuid, value: 1 } },
      ctxFor(OWNER),
    );
    const [row] = (await db.execute(sql`
      SELECT status FROM climb_proposals WHERE uuid = ${proposal.uuid}
    `)) as unknown as Array<{ status: string }>;
    expect(row.status).toBe('open');
    expect(Number((await statsFor(climbUuid)).display_difficulty)).toBe(10);
  });

  it('refuses a hide the setter files on their own climb, through either door', async () => {
    const climbUuid = await ungradedClimb(STRANGER);
    await expect(
      socialProposalMutations.reportClimb(
        {},
        { input: { climbUuid, boardType: 'spray', kind: 'hide', reason: 'Do not want this one up' } },
        ctxFor(STRANGER),
      ),
    ).rejects.toThrow(/your own climb/i);
    await expect(
      socialProposalMutations.createProposal(
        {},
        { input: { climbUuid, boardType: 'spray', type: 'hide', proposedValue: 'true', reason: 'Do not want it' } },
        ctxFor(STRANGER),
      ),
    ).rejects.toThrow(/your own climb/i);
    // A grade proposal from the same setter is the point of the door.
    await sendTick(climbUuid, STRANGER, 10);
    await expect(reportGrade(climbUuid, STRANGER, '7a/V6')).resolves.toMatchObject({ status: 'created' });
  });

  it('refuses the setter override on a spray climb, even for its setter', async () => {
    const climbUuid = await ungradedClimb(STRANGER);
    await expect(
      socialProposalMutations.setterOverrideCommunityStatus(
        {},
        { input: { climbUuid, boardType: 'spray', angle: 40, communityGrade: '7a/V6' } },
        ctxFor(STRANGER),
      ),
    ).rejects.toThrow(/through a proposal/i);
  });

  it('tells open play drawers when a grade is approved, and when it is reverted', async () => {
    const climbUuid = await ungradedClimb(STRANGER);
    await sendTick(climbUuid, STRANGER, 10);

    vi.mocked(queueClimbStatsRecompute).mockClear();
    await reportGrade(climbUuid, OWNER, '7a/V6');
    expect(vi.mocked(queueClimbStatsRecompute).mock.calls).toEqual([['spray', climbUuid, 40]]);

    // An admin deleting the approved proposal reverts the grade: drawers hear that too.
    await db.execute(sql`INSERT INTO community_roles (user_id, role, board_type) VALUES (${OUTSIDER}, 'admin', NULL)`);
    const [proposal] = (await db.execute(sql`
      SELECT uuid FROM climb_proposals WHERE climb_uuid = ${climbUuid} AND status = 'approved'
    `)) as unknown as Array<{ uuid: string }>;
    vi.mocked(queueClimbStatsRecompute).mockClear();
    await socialProposalMutations.deleteProposal({}, { input: { proposalUuid: proposal.uuid } }, ctxFor(OUTSIDER));
    expect(vi.mocked(queueClimbStatsRecompute).mock.calls).toEqual([['spray', climbUuid, 40]]);
    expect(Number((await statsFor(climbUuid)).display_difficulty)).toBe(10);
  });

  it('refuses a grade that is not on the spray grade scale', async () => {
    const climbUuid = await ungradedClimb(STRANGER);
    // 6a/V2 is a MoonBoard label; spray's 6a is V3.
    await expect(reportGrade(climbUuid, OWNER, '6a/V2')).rejects.toMatchObject({
      extensions: { code: 'SPRAY_GRADE_NOT_ON_SCALE' },
    });
    await expect(
      socialProposalMutations.createProposal(
        {},
        { input: { climbUuid, boardType: 'spray', angle: 40, type: 'grade', proposedValue: '6a/V2' } },
        ctxFor(STRANGER),
      ),
    ).rejects.toMatchObject({ extensions: { code: 'SPRAY_GRADE_NOT_ON_SCALE' } });
    const [{ count: proposals }] = (await db.execute(sql`
      SELECT count(*)::int AS count FROM climb_proposals WHERE climb_uuid = ${climbUuid}
    `)) as unknown as Array<{ count: number }>;
    expect(proposals).toBe(0);
  });

  it('refuses grade proposals on an archived wall, the owner’s included, but still takes a report', async () => {
    const climbUuid = await ungradedClimb(STRANGER);
    await sendTick(climbUuid, STRANGER, 10);
    const wall = climbWalls.get(climbUuid)!;
    await db.execute(sql`UPDATE spray_walls SET archived_at = now() WHERE board_uuid = ${wall.uuid}`);

    await expect(reportGrade(climbUuid, OWNER, '7a/V6')).rejects.toMatchObject({
      extensions: { code: 'SPRAY_WALL_ARCHIVED' },
    });
    await expect(
      socialProposalMutations.createProposal(
        {},
        { input: { climbUuid, boardType: 'spray', angle: 40, type: 'grade', proposedValue: '7a/V6' } },
        ctxFor(STRANGER),
      ),
    ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_ARCHIVED' } });
    expect(Number((await statsFor(climbUuid)).display_difficulty)).toBe(10);

    // A hide report is moderation, not a change to the wall: it still lands.
    const report = (await socialProposalMutations.reportClimb(
      {},
      { input: { climbUuid, boardType: 'spray', kind: 'hide', reason: 'Offensive climb name here' } },
      ctxFor(OUTSIDER),
    )) as { status: string };
    expect(report.status).toBe('created');
  });
});

describe('activityFeed and a wall that went private after the fan-out', () => {
  /**
   * A fanned-out feed row, written the way `publishSocialEvent` writes one.
   *
   * By hand on purpose: the publish runs AFTER the mutation's transaction commits,
   * so a row landing in the window between a visibility flip and the publish is
   * exactly the row `purgeSprayWallFeedItems` cannot delete — it deletes rows that
   * exist, and this one did not exist yet.
   */
  async function fanOut(recipient: string, climbUuid: string, layoutId: number) {
    await db.execute(sql`
      INSERT INTO feed_items (recipient_id, actor_id, type, entity_type, entity_id, metadata, created_at)
      VALUES (${recipient}, ${OWNER}, 'ascent', 'climb', ${climbUuid},
              ${JSON.stringify({ climbUuid, boardType: 'spray', layoutId, climbName: 'Secret garage problem' })}::jsonb,
              now())
    `);
  }

  const read = async (viewer: string) => {
    const result = (await activityFeedQueries.activityFeed({}, { input: { limit: 20 } }, ctxFor(viewer))) as {
      items: Array<{ climbUuid: string | null }>;
    };
    return result.items.map((item) => item.climbUuid);
  };

  it('stops serving the row to a follower, and keeps serving it to the owner', async () => {
    const wall = await wallWithAClimb({ isPublic: true });
    await fanOut(STRANGER, wall.climbUuid, wall.wall.layoutId);
    await fanOut(OWNER, wall.climbUuid, wall.wall.layoutId);

    // While the wall is public the follower's feed carries it.
    expect(await read(STRANGER)).toContain(wall.climbUuid);

    // The flip, WITHOUT the purge — the post-commit window.
    await db.execute(sql`UPDATE user_boards SET is_public = false WHERE uuid = ${wall.wall.uuid}`);

    expect(await read(STRANGER)).not.toContain(wall.climbUuid);
    // The owner's own logbook row is untouched: the gate is the wall's visibility
    // rule, not a blanket delete.
    expect(await read(OWNER)).toContain(wall.climbUuid);
  });

  it('authorizes the session even when the feed row has no climb uuid', async () => {
    const sessionId = uuidv4();
    await db.execute(sql`
      INSERT INTO board_sessions (id, board_path, created_by_user_id, is_public)
      VALUES (${sessionId}, 'kilter/1/1/1/40', ${OWNER}, true)
    `);
    await db.execute(sql`
      INSERT INTO feed_items (recipient_id, actor_id, type, entity_type, entity_id, metadata, created_at)
      VALUES (${STRANGER}, ${OWNER}, 'session_summary', 'session', ${sessionId}, ${'{}'}::jsonb, now())
    `);
    const items = (await activityFeedQueries.activityFeed({}, { input: { limit: 20 } }, ctxFor(STRANGER))) as {
      items: Array<{ entityType: string }>;
    };
    expect(items.items.map((item) => item.entityType)).toEqual(['session']);
    // A legacy private session is unlisted and stays readable; an invite-only one does not.
    await db.execute(sql`
      INSERT INTO resource_privacy (kind, resource_id, owner_id, audience)
      VALUES ('session', ${sessionId}, ${OWNER}, 'invite_only')
    `);
    expect(await read(STRANGER)).toEqual([]);
  });
});

describe('the wall UUID is a capability for LISTING, not only for setting', () => {
  const searchInput = (wall: CreatedWall, extra: Partial<ClimbSearchInput> = {}): ClimbSearchInput => ({
    boardName: 'spray',
    layoutId: wall.layoutId,
    sizeId: wall.sizeId,
    setIds: '1',
    angle: 40,
    ...extra,
  });

  /** Did this call get the pre-baked empty page, or a real search context? */
  const listed = async (input: ClimbSearchInput, viewer: string | null) => {
    const context = (await climbQueries.searchClimbs({}, { input }, ctxFor(viewer))) as {
      _cachedClimbs?: unknown[];
    };
    return context._cachedClimbs === undefined;
  };

  it('lets an UNLISTED wall’s link-holder list the climbs they may already set', async () => {
    // `saveClimb` accepts the wall uuid as the right to set on an unlisted wall, and
    // every read gate is by LAYOUT with no unlisted exemption — so a climber handed
    // the link could set a climb and then never see it again. The wall was
    // write-only for them.
    const { wall } = await wallWithAClimb({ isUnlisted: true });

    expect(await listed(searchInput(wall), STRANGER)).toBe(false);
    expect(await listed(searchInput(wall, { sprayWallUuid: wall.uuid }), STRANGER)).toBe(true);
    // Anonymous too: the uuid is the capability, not the session.
    expect(await listed(searchInput(wall, { sprayWallUuid: wall.uuid }), null)).toBe(true);
  });

  it('does NOT open a private wall, and ignores a uuid for another wall', async () => {
    const privateWall = await wallWithAClimb();
    const unlistedWall = await wallWithAClimb({ isUnlisted: true });

    // Private is the difference between unlisted and private: a uuid earns the
    // unlisted exemption and nothing earns this one.
    expect(await listed(searchInput(privateWall.wall, { sprayWallUuid: privateWall.wall.uuid }), STRANGER)).toBe(false);

    // …and a valid uuid for a DIFFERENT wall is not a capability for this layout.
    expect(await listed(searchInput(privateWall.wall, { sprayWallUuid: unlistedWall.wall.uuid }), STRANGER)).toBe(
      false,
    );

    // A uuid that names nothing at all is simply ignored.
    expect(await listed(searchInput(privateWall.wall, { sprayWallUuid: uuidv4() }), STRANGER)).toBe(false);
  });
});

describe('editing holds on the published photo', () => {
  it('copies the stored photo geometry and inherits hold ids without storage access', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    const [source] = await db
      .select()
      .from(sprayWallVersions)
      .where(eq(sprayWallVersions.id, Number(versionId)));
    const [wallBefore] = await db.select().from(sprayWalls).where(eq(sprayWalls.boardUuid, wall.uuid));
    const storage = await import('../storage/s3');
    vi.mocked(storage.getS3ObjectMetadata).mockClear();
    storedPhotoMetadata.clear();

    const draft = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, sourceVersionId: versionId, notes: 'Correcting the holds' } },
      ctxFor(OWNER),
    )) as { id: string; number: number; status: string };
    expect(draft).toMatchObject({ number: 2, status: 'DRAFT' });
    expect(storage.getS3ObjectMetadata).not.toHaveBeenCalled();

    const [storedDraft] = await db
      .select()
      .from(sprayWallVersions)
      .where(eq(sprayWallVersions.id, Number(draft.id)));
    expect(storedDraft).toMatchObject({
      photoKey: source.photoKey,
      photoWidth: source.photoWidth,
      photoHeight: source.photoHeight,
      anchors: source.anchors,
      homography: source.homography,
      notes: 'Correcting the holds',
    });
    const drawn = await db
      .select()
      .from(sprayWallHolds)
      .where(eq(sprayWallHolds.installedVersionId, Number(draft.id)));
    expect(drawn).toEqual([]);
    const draftRender = (await sprayWallQueries.sprayWallRenderData(
      {},
      { uuid: wall.uuid, version: draft.number },
      ctxFor(OWNER),
    )) as { holds: Array<{ id: number }> };
    expect(draftRender.holds.map((hold) => hold.id).sort((left, right) => left - right)).toEqual(holdIds);
    const [wallAfter] = await db.select().from(sprayWalls).where(eq(sprayWalls.boardUuid, wall.uuid));
    expect(wallAfter).toMatchObject({
      referenceWidth: wallBefore.referenceWidth,
      referenceHeight: wallBefore.referenceHeight,
      currentVersionId: wallBefore.currentVersionId,
      holdCount: wallBefore.holdCount,
    });
  });

  it('keeps version-one null anchors and its exact homography without a configured bucket', async () => {
    const wall = await createWall(OWNER);
    const photoId = registerUploadedPhoto(wall.uuid);
    const first = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId } },
      ctxFor(OWNER),
    )) as { id: string };
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: first.id } }, ctxFor(OWNER));
    const [source] = await db
      .select()
      .from(sprayWallVersions)
      .where(eq(sprayWallVersions.id, Number(first.id)));
    expect(source.anchors).toBeNull();
    const storage = await import('../storage/s3');
    vi.mocked(storage.isS3Configured).mockReturnValue(false);
    vi.mocked(storage.getS3ObjectMetadata).mockClear();

    const draft = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, sourceVersionId: first.id } },
      ctxFor(OWNER),
    )) as { id: string; number: number };
    expect(draft.number).toBe(2);
    const [stored] = await db
      .select()
      .from(sprayWallVersions)
      .where(eq(sprayWallVersions.id, Number(draft.id)));
    expect(stored.anchors).toBeNull();
    expect(stored.homography).toEqual(source.homography);
    expect(storage.getS3ObjectMetadata).not.toHaveBeenCalled();
  });

  it('preserves a legacy null homography rather than solving another mapping', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER);
    await db
      .update(sprayWallVersions)
      .set({ homography: null })
      .where(eq(sprayWallVersions.id, Number(versionId)));
    const draft = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, sourceVersionId: versionId } },
      ctxFor(OWNER),
    )) as { id: string };
    const [stored] = await db
      .select()
      .from(sprayWallVersions)
      .where(eq(sprayWallVersions.id, Number(draft.id)));
    expect(stored.homography).toBeNull();
    expect(stored.anchors).toEqual(ANCHORS);
  });

  it('refuses unauthenticated callers and viewers who cannot edit the wall', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER);
    for (const viewer of [null, STRANGER]) {
      await expect(
        sprayWallMutations.createSprayWallVersion(
          {},
          { input: { wallUuid: wall.uuid, sourceVersionId: versionId } },
          ctxFor(viewer),
        ),
      ).rejects.toThrow();
    }
    const drafts = await db
      .select({ id: sprayWallVersions.id })
      .from(sprayWallVersions)
      .innerJoin(sprayWalls, eq(sprayWalls.id, sprayWallVersions.wallId))
      .where(and(eq(sprayWalls.boardUuid, wall.uuid), eq(sprayWallVersions.status, 'draft')));
    expect(drafts).toEqual([]);
  });

  it('refuses a missing, foreign or superseded source version', async () => {
    const first = await createPublishedWall(OWNER);
    const foreign = await createPublishedWall(OWNER);
    const next = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: first.wall.uuid, sourceVersionId: first.versionId } },
      ctxFor(OWNER),
    )) as { id: string };
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: next.id } }, ctxFor(OWNER));

    for (const sourceVersionId of ['2147483647', foreign.versionId, first.versionId]) {
      await expect(
        sprayWallMutations.createSprayWallVersion(
          {},
          { input: { wallUuid: first.wall.uuid, sourceVersionId } },
          ctxFor(OWNER),
        ),
      ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_SOURCE_VERSION_NOT_CURRENT' } });
    }
    // A legacy row may still say published while the wall points at its successor.
    await db
      .update(sprayWallVersions)
      .set({ status: 'published' })
      .where(eq(sprayWallVersions.id, Number(first.versionId)));
    await expect(
      sprayWallMutations.createSprayWallVersion(
        {},
        { input: { wallUuid: first.wall.uuid, sourceVersionId: first.versionId } },
        ctxFor(OWNER),
      ),
    ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_SOURCE_VERSION_NOT_CURRENT' } });
  });

  it('refuses a source when the wall has no current published version', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER);
    await db.update(sprayWalls).set({ currentVersionId: null }).where(eq(sprayWalls.boardUuid, wall.uuid));

    await expect(
      sprayWallMutations.createSprayWallVersion(
        {},
        { input: { wallUuid: wall.uuid, sourceVersionId: versionId } },
        ctxFor(OWNER),
      ),
    ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_SOURCE_VERSION_NOT_CURRENT' } });
    const drafts = await db
      .select({ id: sprayWallVersions.id })
      .from(sprayWallVersions)
      .innerJoin(sprayWalls, eq(sprayWalls.id, sprayWallVersions.wallId))
      .where(and(eq(sprayWalls.boardUuid, wall.uuid), eq(sprayWallVersions.status, 'draft')));
    expect(drafts).toEqual([]);
  });

  it.each([{ photoKey: null }, { photoWidth: null }, { photoHeight: 0 }])(
    'refuses a source photo missing stored metadata: %j',
    async (missingPhoto) => {
      const { wall, versionId } = await createPublishedWall(OWNER);
      await db
        .update(sprayWallVersions)
        .set(missingPhoto)
        .where(eq(sprayWallVersions.id, Number(versionId)));
      await expect(
        sprayWallMutations.createSprayWallVersion(
          {},
          { input: { wallUuid: wall.uuid, sourceVersionId: versionId } },
          ctxFor(OWNER),
        ),
      ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_PHOTO_MISSING' } });
    },
  );

  it('allows only one draft when two editors reuse the same photo concurrently', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER);
    const create = () =>
      sprayWallMutations.createSprayWallVersion(
        {},
        { input: { wallUuid: wall.uuid, sourceVersionId: versionId } },
        ctxFor(OWNER),
      );
    const results = await Promise.allSettled([create(), create()]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { extensions: { code: 'SPRAY_WALL_DRAFT_ALREADY_OPEN' } },
    });
    const drafts = await db
      .select({ versionNumber: sprayWallVersions.versionNumber })
      .from(sprayWallVersions)
      .innerJoin(sprayWalls, eq(sprayWalls.id, sprayWallVersions.wallId))
      .where(and(eq(sprayWalls.boardUuid, wall.uuid), eq(sprayWallVersions.status, 'draft')));
    expect(drafts).toHaveLength(1);
    expect(drafts[0].versionNumber).toBe(2);
  });

  it('rechecks the published source when another version publishes while it waits for the lock', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER);
    // Another editor's draft, published by the transaction below.
    const next = { id: await abandonedDraftRow(wall.layoutId, 2) };
    const [wallRow] = await db.select().from(sprayWalls).where(eq(sprayWalls.boardUuid, wall.uuid));
    let releaseLock: () => void = () => {};
    let announceLock: () => void = () => {};
    const lockHeld = new Promise<void>((resolve) => {
      announceLock = resolve;
    });
    const mayPublish = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const publish = db.transaction(async (transaction) => {
      await lockWallForWrite(transaction, wallRow.id);
      announceLock();
      await mayPublish;
      await transaction
        .update(sprayWallVersions)
        .set({ status: 'superseded' })
        .where(eq(sprayWallVersions.id, Number(versionId)));
      await transaction
        .update(sprayWallVersions)
        .set({ status: 'published' })
        .where(eq(sprayWallVersions.id, Number(next.id)));
      await transaction
        .update(sprayWalls)
        .set({ currentVersionId: Number(next.id) })
        .where(eq(sprayWalls.id, wallRow.id));
    });
    await lockHeld;
    const create = sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, sourceVersionId: versionId } },
      ctxFor(OWNER),
    );
    const staleSourceRejected = expect(create).rejects.toMatchObject({
      extensions: { code: 'SPRAY_WALL_SOURCE_VERSION_NOT_CURRENT' },
    });
    try {
      // Wait for PostgreSQL to confirm the create is queued behind this wall's
      // lock, rather than assuming it reached the lock within a fixed delay.
      await vi.waitFor(
        async () => {
          const [lock] = (await db.execute(sql`
            SELECT EXISTS (
              SELECT 1 FROM pg_locks
              WHERE locktype = 'advisory'
                AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
                AND classid = ${SPRAY_WALL_WRITE_LOCK_NAMESPACE}
                AND objid = ${wallRow.id}
                AND objsubid = 2
                AND NOT granted
            ) AS waiting
          `)) as unknown as Array<{ waiting: boolean }>;
          expect(lock.waiting).toBe(true);
        },
        { timeout: 5000 },
      );
    } finally {
      releaseLock();
      await publish;
    }
    await staleSourceRejected;
    const versions = await db.select().from(sprayWallVersions).where(eq(sprayWallVersions.wallId, wallRow.id));
    expect(versions).toHaveLength(2);
    expect(versions.some((version) => version.status === 'draft')).toBe(false);
  });
});

describe('version 1 is the only photo a wall takes', () => {
  it('takes version 1 without anchors and refuses a later photo, anchored or not', async () => {
    // On version 1 the photo's own pixel box IS the canonical frame, so the identity
    // homography is right. A later photo was the retired in-place reset; a reset is
    // a clone now (`resetSprayWall`), which starts again at version 1.
    const wall = await createWall(OWNER);
    const firstPhoto = registerUploadedPhoto(wall.uuid);
    const first = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId: firstPhoto } },
      ctxFor(OWNER),
    )) as { id: string; number: number };
    expect(first.number).toBe(1);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: first.id } }, ctxFor(OWNER));

    const secondPhoto = registerUploadedPhoto(wall.uuid);
    for (const anchors of [undefined, ANCHORS]) {
      await expect(
        sprayWallMutations.createSprayWallVersion(
          {},
          { input: { wallUuid: wall.uuid, photoId: secondPhoto, ...(anchors ? { anchors } : {}) } },
          ctxFor(OWNER),
        ),
      ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_RESET_RETIRED' } });
    }
  });

  it('derives the frame from the photo it actually has, when a discard lands while it waits for the lock', async () => {
    // The frame used to be read BEFORE the transaction: a concurrent discard of
    // version 1 clears it to NULL, and the version created next then inherited a
    // frame belonging to a photograph that no longer exists — putting every hold
    // drawn on the recreated version 1 in the discarded generation's coordinates.
    const wall = await createWall(OWNER);
    const firstPhoto = registerUploadedPhoto(wall.uuid, { width: 1200, height: 900 });
    const draft = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId: firstPhoto, anchors: ANCHORS } },
      ctxFor(OWNER),
    )) as { id: string };

    const [wallRow] = (await db.execute(sql`
      SELECT id, reference_width FROM spray_walls WHERE layout_id = ${wall.layoutId}
    `)) as unknown as Array<{ id: number; reference_width: number }>;
    expect(Number(wallRow.reference_width)).toBe(800);

    // A replacement photo of a DIFFERENT size, so inheriting the stale frame and
    // deriving a fresh one give different answers.
    const replacementPhoto = registerUploadedPhoto(wall.uuid, { width: 2000, height: 1000 });

    let lockHeld: () => void = () => {};
    const lockIsHeld = new Promise<void>((resolve) => {
      lockHeld = resolve;
    });
    let letTheDiscardCommit: () => void = () => {};
    const discardMayCommit = new Promise<void>((resolve) => {
      letTheDiscardCommit = resolve;
    });

    // The competing transaction: it holds the wall lock, and while the create below
    // is queued behind it, it does exactly what `discardSprayWallVersion` does —
    // drops the version and clears the frame — then commits.
    const discard = db.transaction(async (tx) => {
      await lockWallForWrite(tx, Number(wallRow.id));
      lockHeld();
      await discardMayCommit;
      await tx.execute(sql`DELETE FROM spray_wall_versions WHERE id = ${draft.id}`);
      await tx.execute(sql`
        UPDATE spray_walls SET reference_width = NULL, reference_height = NULL WHERE id = ${wallRow.id}
      `);
    });

    await lockIsHeld;
    const create = sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId: replacementPhoto } },
      ctxFor(OWNER),
    );
    // Let the create reach the lock and block on it before the discard commits.
    await new Promise((resolve) => setTimeout(resolve, 300));
    letTheDiscardCommit();
    await discard;

    // It is version 1 again, and its frame is its OWN photo, not the discarded
    // one's 800x620.
    await expect(create).resolves.toMatchObject({ number: 1 });
    const [frame] = (await db.execute(sql`
      SELECT reference_width, reference_height FROM spray_walls WHERE layout_id = ${wall.layoutId}
    `)) as unknown as Array<{ reference_width: number; reference_height: number }>;
    expect({ width: Number(frame.reference_width), height: Number(frame.reference_height) }).toEqual({
      width: 2000,
      height: 1000,
    });
  });
});

describe('newClimbFeed announces published climbs only', () => {
  it('leaves a draft out of both the page and the count', async () => {
    // The feed filtered on `board_type` + `layout_id` + `is_hidden` and nothing else,
    // so an anonymous caller read every unpublished draft on a public wall. The count
    // carries the same predicate as the page, or the total promises rows the list
    // never hands back.
    const { wall, holdIds } = await createPublishedWall(OWNER, { isPublic: true });
    const climbOn = (name: string, isDraft: boolean) =>
      climbMutations.saveClimb(
        {},
        {
          input: {
            boardType: 'spray',
            layoutId: wall.layoutId,
            name,
            isDraft,
            frames: framesFor(holdIds),
            angle: 40,
            ...(isDraft ? {} : { userGrade: '6b/V4' }),
          },
        },
        ctxFor(OWNER),
      );

    await climbOn('Published problem', false);
    await climbOn('Unfinished problem', true);

    const feed = await newClimbSubscriptionResolvers.Query.newClimbFeed(
      {},
      { input: { boardType: 'spray', layoutId: wall.layoutId, limit: 20, offset: 0 } },
      ctxFor(null),
    );
    expect(feed.items.map((item) => item.name)).toEqual(['Published problem']);
    expect(feed.totalCount).toBe(1);

    // The two predicates are not one predicate. `saveClimb` writes
    // `is_listed = !is_draft`, so a climb created through the API can never be a
    // LISTED draft — which is exactly why the draft half has to be asserted on its
    // own: with `is_listed` alone, a future writer that decouples the two columns
    // (or a hand-edited row) puts the draft straight back in an anonymous feed.
    await db.execute(sql`
      UPDATE board_climbs SET is_listed = true WHERE board_type = 'spray' AND name = 'Unfinished problem'
    `);
    const withAListedDraft = await newClimbSubscriptionResolvers.Query.newClimbFeed(
      {},
      { input: { boardType: 'spray', layoutId: wall.layoutId, limit: 20, offset: 0 } },
      ctxFor(null),
    );
    expect(withAListedDraft.items.map((item) => item.name)).toEqual(['Published problem']);
    expect(withAListedDraft.totalCount).toBe(1);

    // An UNLISTED (withdrawn) climb is out too, and the count follows it out.
    await db.execute(sql`
      UPDATE board_climbs SET is_listed = false
      WHERE board_type = 'spray' AND name IN ('Published problem', 'Unfinished problem')
    `);
    const afterWithdrawal = await newClimbSubscriptionResolvers.Query.newClimbFeed(
      {},
      { input: { boardType: 'spray', layoutId: wall.layoutId, limit: 20, offset: 0 } },
      ctxFor(null),
    );
    expect(afterWithdrawal.items).toEqual([]);
    expect(afterWithdrawal.totalCount).toBe(0);
  });
});

describe('the publish path’s bookkeeping', () => {
  it('refuses to publish when current_version_id does not point at a published row', async () => {
    // The supersede UPDATE carries `status = 'published'` as a guard, and a guard
    // that matched nothing used to be a silent no-op: the publish moved
    // `current_version_id` on anyway, leaving the wall with two published versions or
    // pointing at a superseded one. Unreachable through the API, so it means a
    // hand-edited row — which is exactly when a loud failure is worth having.
    const { wall, versionId } = await createPublishedWall(OWNER);
    const reset = await openHoldEditDraft(wall.uuid, versionId);

    await db.execute(sql`
      UPDATE spray_wall_versions SET status = 'superseded'
      WHERE wall_id = (SELECT id FROM spray_walls WHERE layout_id = ${wall.layoutId}) AND version_number = 1
    `);

    await expect(
      sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: reset.id } }, ctxFor(OWNER)),
    ).rejects.toThrow(/unexpected state/i);

    // Nothing moved: the wall still points at version 1.
    const [row] = (await db.execute(sql`
      SELECT v.version_number FROM spray_walls w
      JOIN spray_wall_versions v ON v.id = w.current_version_id
      WHERE w.layout_id = ${wall.layoutId}
    `)) as unknown as Array<{ version_number: number }>;
    expect(row.version_number).toBe(1);
  });

  it('presigns each version once per wall read, not twice for the current one', async () => {
    // `currentVersion` and the matching entry in `versions` are the same row, and
    // rendering it twice minted two signatures for the photo and two for its
    // thumbnail on every wall read.
    const { wall } = await createPublishedWall(OWNER);
    presignedUrls.length = 0;

    const payload = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
      currentVersion: { id: string; photo: { url: string } } | null;
      versions: Array<{ id: string; photo: { url: string } }>;
    };

    // One version on the wall, so one photo + one thumbnail signature.
    expect(payload.versions).toHaveLength(1);
    expect(presignedUrls).toHaveLength(2);
    // …and `currentVersion` IS that entry, not a second render of it.
    expect(payload.currentVersion).toBe(payload.versions[0]);
  });
});

describe('the full-resolution photo copy (#5911)', () => {
  type RenderWithFull = { photo: { url: string; expiresAt: string }; photoFullUrl: string | null } | null;

  /** A published wall whose v1 photo has the given stored size, plus its base key. */
  async function publishedWallWithPhoto(size: { width: number; height: number }) {
    const wall = await createWall(OWNER);
    const photoId = registerUploadedPhoto(wall.uuid, size);
    const version = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId, anchors: ANCHORS } },
      ctxFor(OWNER),
    )) as { id: string };
    await sprayWallMutations.upsertSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: version.id, holds: [{ cx: 300, cy: 300, r: 24 }] } },
      ctxFor(OWNER),
    );
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: version.id } }, ctxFor(OWNER));
    return { wall, baseKey: sprayWallPhotoKey(wall.uuid, photoId) };
  }

  const renderFor = async (uuid: string, userId = OWNER) =>
    (await sprayWallQueries.sprayWallRenderData({}, { uuid }, ctxFor(userId))) as RenderWithFull;

  beforeEach(() => {
    resetSprayFullPhotoPresenceCache();
  });

  it('signs the full copy when the upload wrote one, and checks storage once per key', async () => {
    const { wall, baseKey } = await publishedWallWithPhoto({ width: 2048, height: 1536 });
    const fullKey = sprayWallFullPhotoKey(baseKey);
    storedPhotoMetadata.set(fullKey, { width: '4096', height: '3072' });
    const storage = await import('../storage/s3');
    vi.mocked(storage.getS3ObjectMetadataStrict).mockClear();

    const first = await renderFor(wall.uuid);
    expect(first!.photoFullUrl).toBe(`https://private.example/${fullKey}?X-Amz-Signature=stub`);
    // Same pixels as `photo`, so the canonical frame the holds live in is untouched.
    expect(first!.photo.url).toContain(baseKey);

    // The answer never changes for a key, so a second read costs no HEAD.
    const second = await renderFor(wall.uuid);
    expect(second!.photoFullUrl).toContain(fullKey);
    expect(storage.getS3ObjectMetadataStrict).toHaveBeenCalledTimes(1);
  });

  it('answers null for a 2048 px photo the upload kept as-is', async () => {
    // Every photo the app compressed to 2048 px before #5911 looks like this: a
    // base at exactly the cap and nothing beside it.
    const { wall } = await publishedWallWithPhoto({ width: 1536, height: 2048 });
    expect((await renderFor(wall.uuid))!.photoFullUrl).toBeNull();
  });

  it('answers null for a smaller photo without asking storage', async () => {
    // A base under the cap was never resized, so no full copy can exist.
    const { wall } = await publishedWallWithPhoto({ width: 1200, height: 900 });
    const storage = await import('../storage/s3');
    vi.mocked(storage.getS3ObjectMetadataStrict).mockClear();

    expect((await renderFor(wall.uuid))!.photoFullUrl).toBeNull();
    expect(storage.getS3ObjectMetadataStrict).not.toHaveBeenCalled();
  });

  it('answers null on a storage outage, still renders the base, and asks again next time', async () => {
    const { wall, baseKey } = await publishedWallWithPhoto({ width: 2048, height: 1536 });
    storedPhotoMetadata.set(sprayWallFullPhotoKey(baseKey), { width: '4096', height: '3072' });
    const storage = await import('../storage/s3');
    vi.mocked(storage.getS3ObjectMetadataStrict).mockRejectedValueOnce(new Error('synthetic R2 outage'));

    const duringOutage = await renderFor(wall.uuid);
    expect(duringOutage!.photo.url).toContain(baseKey);
    expect(duringOutage!.photoFullUrl).toBeNull();

    // The outage was not remembered as "no full copy".
    expect((await renderFor(wall.uuid))!.photoFullUrl).toContain(sprayWallFullPhotoKey(baseKey));
  });

  it('follows the photo key, so a version reusing the published photo gets the same full copy', async () => {
    const { wall, baseKey } = await publishedWallWithPhoto({ width: 2048, height: 1536 });
    storedPhotoMetadata.set(sprayWallFullPhotoKey(baseKey), { width: '4096', height: '3072' });
    const current = (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
      currentVersion: { id: string };
    };

    const reuse = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, sourceVersionId: current.currentVersion.id } },
      ctxFor(OWNER),
    )) as { number: number };

    const draft = (await sprayWallQueries.sprayWallRenderData(
      {},
      { uuid: wall.uuid, version: reuse.number },
      ctxFor(OWNER),
    )) as RenderWithFull;
    expect(draft!.photoFullUrl).toContain(sprayWallFullPhotoKey(baseKey));
  });
});

describe('the two readers #5495 left without an explicit gate test', () => {
  it('recentBetaLinks drops a private wall’s beta, and keeps the owner’s', async () => {
    // The rows carry the climb NAME, and the cache below the gate is keyed on the
    // scope with no viewer in it — so the check has to come first and has to hold.
    const { wall, climbUuid } = await wallWithAClimb();
    await db.execute(sql`
      INSERT INTO board_beta_links (board_type, climb_uuid, link, foreign_username, angle, thumbnail, is_listed, created_at)
      VALUES ('spray', ${climbUuid}, 'https://www.instagram.com/p/SW05C/', 'someclimber', 40,
              '/static/beta-link-thumbnails/instagram/sw05c.jpg', true, now()::text)
    `);

    const read = (viewer: string | null) =>
      betaLinkQueries.recentBetaLinks({}, { boardType: 'spray', layoutId: wall.layoutId, limit: 10 }, ctxFor(viewer));

    expect(await read(null)).toEqual([]);
    expect(await read(STRANGER)).toEqual([]);
    expect((await read(OWNER)).map((entry) => entry.climbName)).toEqual(['Secret garage problem']);
  });

  it('userProfileStats hides a private wall’s LAYOUT from a stranger', async () => {
    // `layoutStats` names a layout id per board type, which is the enumerable key
    // every other spray gate protects — and a profile is readable without signing in.
    const { wall, climbUuid } = await wallWithAClimb();
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, climb_uuid, board_type, angle, status, difficulty, climbed_at, created_at, updated_at)
      VALUES (${uuidv4()}, ${OWNER}, ${climbUuid}, 'spray', 40, 'send', 18, now(), now(), now())
    `);

    const layoutIds = async (viewer: string | null) => {
      const stats = await tickQueries.userProfileStats({}, { userId: OWNER }, ctxFor(viewer));
      return stats.layoutStats.filter((entry) => entry.boardType === 'spray').map((entry) => entry.layoutId);
    };

    expect(await layoutIds(null)).toEqual([]);
    expect(await layoutIds(STRANGER)).toEqual([]);
    expect(await layoutIds(OWNER)).toEqual([wall.layoutId]);
  });
});

describe('the owner’s own session summary', () => {
  it('names their private wall’s climb as the hardest send, for them only', async () => {
    // The helper hard-coded a null viewer, which was right for a caller with no
    // context and wrong for `sessionSummary` and `endSession`, where the viewer IS
    // known: the hardest send of a garage session is usually on the garage wall, and
    // the owner was shown "Unknown climb" for their own climb.
    const { wall, climbUuid } = await wallWithAClimb();
    const sessionId = uuidv4();
    await db.execute(sql`
      INSERT INTO board_sessions (id, board_path, created_by_user_id, started_at, ended_at, created_at, last_activity)
      VALUES (${sessionId}, ${`spray/${wall.layoutId}/${wall.sizeId}/1/40`}, ${OWNER}, now() - interval '1 hour', now(), now(), now())
    `);
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, climb_uuid, board_type, angle, status, difficulty, session_id, climbed_at, created_at, updated_at)
      VALUES (${uuidv4()}, ${OWNER}, ${climbUuid}, 'spray', 40, 'send', 18, ${sessionId}, now(), now(), now())
    `);

    const asOwner = (await generateSessionSummary(sessionId, OWNER)) as {
      hardestClimb?: { climbName?: string };
    } | null;
    expect(asOwner?.hardestClimb?.climbName).toBe('Secret garage problem');

    const asStranger = (await generateSessionSummary(sessionId, STRANGER)) as {
      hardestClimb?: { climbName?: string };
    } | null;
    expect(asStranger?.hardestClimb?.climbName ?? 'Unknown climb').not.toBe('Secret garage problem');
  });
});

/**
 * #5513: the visibility a climber picks when they create a wall has to survive
 * them closing the app before they publish.
 *
 * The wizard used to create every wall private and apply the choice with an
 * `updateSprayWall` straight after the first publish — from React state. A climber
 * who closed the app mid-wizard and resumed the wall later came back to a fresh
 * builder whose visibility was the private default, so the resumed publish never
 * made that second call and the wall stayed private whatever they had picked.
 *
 * The choice now lives on the wall row from the moment it is created, and the
 * first publish applies it. Every test here publishes WITHOUT an `updateSprayWall`
 * — exactly what a resumed run does.
 */
describe('a wall keeps the visibility picked at creation through a resumed publish (#5513)', () => {
  const visibilityOf = async (uuid: string) => {
    const [row] = (await db.execute(sql`
      SELECT board.is_public, board.is_unlisted, wall.pending_is_public, wall.pending_is_unlisted,
             wall.public_photo_key
      FROM user_boards board
      JOIN spray_walls wall ON wall.board_uuid = board.uuid
      WHERE board.uuid = ${uuid}
    `)) as unknown as Array<{
      is_public: boolean;
      is_unlisted: boolean;
      pending_is_public: boolean | null;
      pending_is_unlisted: boolean | null;
      public_photo_key: string | null;
    }>;
    return row;
  };

  it('publishes a wall created public as public, with its photo in the public bucket', async () => {
    const { wall } = await createPublishedWall(OWNER, { isPublic: true });

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(true);
    expect(row.is_unlisted).toBe(false);
    // Applied once: a later publish (a reset) finds nothing pending.
    expect(row.pending_is_public).toBeNull();
    expect(row.pending_is_unlisted).toBeNull();
    // Going public on the first publish copies the photo, as any promotion does.
    expect(row.public_photo_key).not.toBeNull();
    expect(publicBucketObjects.has(row.public_photo_key!)).toBe(true);
    expect(await sprayWallQueries.sprayWallByLayout({}, { layoutId: wall.layoutId }, ctxFor(STRANGER))).not.toBeNull();
  });

  it('holds a public wall private until its first publish', async () => {
    const wall = await createWall(OWNER, { isPublic: true });

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(false);
    expect(row.is_unlisted).toBe(false);
    expect(row.pending_is_public).toBe(true);
    expect(row.pending_is_unlisted).toBe(false);
    expect(await sprayWallQueries.sprayWallByLayout({}, { layoutId: wall.layoutId }, ctxFor(STRANGER))).toBeNull();
  });

  it('publishes a wall created unlisted as unlisted, and copies nothing public', async () => {
    const { wall } = await createPublishedWall(OWNER, { isUnlisted: true });

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(false);
    expect(row.is_unlisted).toBe(true);
    expect(row.pending_is_public).toBeNull();
    expect(row.pending_is_unlisted).toBeNull();
    expect(row.public_photo_key).toBeNull();
    expect(publicBucketObjects.size).toBe(0);
  });

  it('keeps a wall created private private', async () => {
    const { wall } = await createPublishedWall(OWNER, { isPublic: false, isUnlisted: false });

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(false);
    expect(row.is_unlisted).toBe(false);
    expect(row.pending_is_public).toBeNull();
    expect(row.pending_is_unlisted).toBeNull();
    expect(await sprayWallQueries.sprayWallByLayout({}, { layoutId: wall.layoutId }, ctxFor(STRANGER))).toBeNull();
  });

  /** Upload a photo and open a draft version on an existing wall, anchored. */
  const openDraft = async (wallUuid: string): Promise<string> => {
    const photoId = registerUploadedPhoto(wallUuid);
    const version = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid, photoId, anchors: ANCHORS } },
      ctxFor(OWNER),
    )) as { id: string };
    return version.id;
  };

  it('applies a pending choice on the FIRST publish only, never on a later one', async () => {
    const { wall, versionId: publishedId } = await createPublishedWall(OWNER);
    // A pair left standing after the first publish — what a backend rolled back
    // across this change leaves behind, since it never clears the columns.
    await db.execute(sql`
      UPDATE spray_walls SET pending_is_public = true, pending_is_unlisted = false
      WHERE board_uuid = ${wall.uuid}
    `);

    // A later publish is a hold edit on the published photo.
    const later = await openHoldEditDraft(wall.uuid, publishedId);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: later.id } }, ctxFor(OWNER));

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(false);
    expect(row.public_photo_key).toBeNull();
    // …and the stale pair is cleared, not left for the next one.
    expect(row.pending_is_public).toBeNull();
  });

  it('retries a failed post-publish photo copy once, so a resumed publish still gets its photo', async () => {
    // A resumed wizard run never re-states public after its publish, so the
    // server cannot wait for that call to heal one transient failure.
    const { copyObjectBetweenBuckets } = await import('../storage/s3');
    vi.mocked(copyObjectBetweenBuckets).mockRejectedValueOnce(new Error('media bucket blipped'));

    const { wall } = await createPublishedWall(OWNER, { isPublic: true });

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(true);
    expect(row.public_photo_key).not.toBeNull();
    expect(publicBucketObjects.has(row.public_photo_key!)).toBe(true);
  });

  it('heals a public wall with no public copy on the next edit, not only a re-stated public', async () => {
    const { copyObjectBetweenBuckets } = await import('../storage/s3');
    vi.mocked(copyObjectBetweenBuckets)
      .mockRejectedValueOnce(new Error('media bucket unreachable'))
      .mockRejectedValueOnce(new Error('media bucket still unreachable'));

    const { wall } = await createPublishedWall(OWNER, { isPublic: true });
    expect((await visibilityOf(wall.uuid)).public_photo_key).toBeNull();

    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, name: 'Renamed wall' } }, ctxFor(OWNER));

    const healed = await visibilityOf(wall.uuid);
    expect(healed.is_public).toBe(true);
    expect(healed.public_photo_key).not.toBeNull();
    expect(publicBucketObjects.has(healed.public_photo_key!)).toBe(true);
  });

  it('heals a public wall whose post-publish photo copy failed when public is re-stated', async () => {
    const { copyObjectBetweenBuckets } = await import('../storage/s3');
    vi.mocked(copyObjectBetweenBuckets)
      .mockRejectedValueOnce(new Error('media bucket unreachable'))
      .mockRejectedValueOnce(new Error('media bucket still unreachable'));

    const { wall } = await createPublishedWall(OWNER, { isPublic: true });
    const broken = await visibilityOf(wall.uuid);
    expect(broken.is_public).toBe(true);
    expect(broken.public_photo_key).toBeNull();

    // What the wizard sends straight after its publish.
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));

    const healed = await visibilityOf(wall.uuid);
    expect(healed.public_photo_key).not.toBeNull();
    expect(publicBucketObjects.has(healed.public_photo_key!)).toBe(true);
  });

  it('never copies an admin-hidden wall’s photo into the public bucket on publish', async () => {
    const wall = await createWall(OWNER, { isPublic: true });
    await db.execute(sql`UPDATE spray_walls SET hidden_at = now() WHERE board_uuid = ${wall.uuid}`);

    const versionId = await openDraft(wall.uuid);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId } }, ctxFor(OWNER));

    const row = await visibilityOf(wall.uuid);
    expect(row.public_photo_key).toBeNull();
    // The copy made before the guard said no is deleted, not left world-readable.
    expect(publicBucketObjects.size).toBe(0);
  });

  it('never copies an admin-hidden wall’s photo when its owner makes it public (#5797)', async () => {
    const { wall } = await createPublishedWall(OWNER);
    await db.execute(sql`UPDATE spray_walls SET hidden_at = now() WHERE board_uuid = ${wall.uuid}`);

    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));
    // Re-stating public is the self-heal path, and it must refuse too.
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(true);
    expect(row.public_photo_key).toBeNull();
    expect(publicBucketObjects.size).toBe(0);
  });

  it('applies a public choice on a version-1 commit, photo copy included', async () => {
    const wall = await createWall(OWNER, { isPublic: true });
    const versionId = await openDraft(wall.uuid);

    await sprayWallMutations.commitSprayWallVersion(
      {},
      {
        input: {
          wallUuid: wall.uuid,
          versionId,
          kept: [],
          removed: [],
          added: [{ detection: { cx: 100, cy: 120, r: 24 } }],
        },
      },
      ctxFor(OWNER),
    );

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(true);
    expect(row.pending_is_public).toBeNull();
    expect(row.public_photo_key).not.toBeNull();
    expect(publicBucketObjects.has(row.public_photo_key!)).toBe(true);
  });

  it('keeps the half of a pending choice an explicit update does not state', async () => {
    // Created public, then an update that names only `isUnlisted`: the pending
    // public request is not the caller's to have dropped.
    const wall = await createWall(OWNER, { isPublic: true });
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isUnlisted: false } }, ctxFor(OWNER));

    const versionId = await openDraft(wall.uuid);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId } }, ctxFor(OWNER));

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(true);
    expect(row.is_unlisted).toBe(false);
    expect(row.pending_is_public).toBeNull();
  });

  it('lets an explicit choice before the first publish clear a pending unlisted request too', async () => {
    const wall = await createWall(OWNER, { isUnlisted: true });
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isUnlisted: false } }, ctxFor(OWNER));

    const versionId = await openDraft(wall.uuid);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId } }, ctxFor(OWNER));

    const row = await visibilityOf(wall.uuid);
    expect(row.is_unlisted).toBe(false);
    expect(row.is_public).toBe(false);
    expect(row.pending_is_public).toBeNull();
    expect(row.pending_is_unlisted).toBeNull();
  });

  it('lets a visibility change before the first publish win over the creation-time choice', async () => {
    const wall = await createWall(OWNER, { isPublic: true });
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: false } }, ctxFor(OWNER));

    const photoId = registerUploadedPhoto(wall.uuid);
    const version = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId, anchors: ANCHORS } },
      ctxFor(OWNER),
    )) as { id: string };
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: version.id } }, ctxFor(OWNER));

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(false);
    expect(row.pending_is_public).toBeNull();
  });

  // The add-wall wizard names the wall and picks who sees it AFTER the photo
  // upload: the row is created private with a default name, and one
  // `updateSprayWall` carries the details just before the first publish. That
  // call parks the choice exactly as `createSprayWall` does.

  /** Whether STRANGER's board search turns the wall up by name. */
  const strangerFinds = async (name: string, uuid: string): Promise<boolean> => {
    const search = (await socialBoardQueries.searchBoards(
      {},
      { input: { query: name, limit: 20, offset: 0 } },
      ctxFor(STRANGER),
    )) as { boards: Array<{ uuid: string }> };
    return search.boards.some((board) => board.uuid === uuid);
  };

  const publishFirst = async (wallUuid: string) => {
    const versionId = await openDraft(wallUuid);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId } }, ctxFor(OWNER));
  };

  /** A public gym owned by OUTSIDER, with `member` joined at `role`, optionally at a point. */
  const gymWithMember = async (
    member: string,
    role: 'admin' | 'member',
    point: { latitude: number; longitude: number } | null = null,
  ): Promise<{ uuid: string; id: number }> => {
    const gymUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO gyms (uuid, name, slug, owner_id, is_public, latitude, longitude, created_at, updated_at)
      VALUES (${gymUuid}, 'Parking Gym', ${gymUuid}, ${OUTSIDER}, true,
              ${point?.latitude ?? null}, ${point?.longitude ?? null}, now(), now())
    `);
    const [gym] = (await db.execute(sql`SELECT id FROM gyms WHERE uuid = ${gymUuid}`)) as unknown as Array<{
      id: number;
    }>;
    await db.execute(sql`
      INSERT INTO gym_members (gym_id, user_id, role, created_at)
      VALUES (${gym.id}, ${member}, ${role}, now())
    `);
    return { uuid: gymUuid, id: Number(gym.id) };
  };

  it('holds a public choice made by update until the first publish, photo copy included', async () => {
    const wall = await createWall(OWNER, { name: 'Parked public garage' });
    const { copyObjectBetweenBuckets } = await import('../storage/s3');
    vi.mocked(copyObjectBetweenBuckets).mockClear();

    const updated = (await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: wall.uuid, isPublic: true } },
      ctxFor(OWNER),
    )) as { board: { isPublic: boolean }; publicPhotoUrl: string | null; pendingVisibility: unknown };
    expect(updated.board.isPublic).toBe(false);
    expect(updated.publicPhotoUrl).toBeNull();
    expect(updated.pendingVisibility).toEqual({ isPublic: true, isUnlisted: false });

    const parked = await visibilityOf(wall.uuid);
    expect(parked).toMatchObject({
      is_public: false,
      is_unlisted: false,
      pending_is_public: true,
      pending_is_unlisted: false,
      public_photo_key: null,
    });
    expect(copyObjectBetweenBuckets).not.toHaveBeenCalled();
    expect(publicBucketObjects.size).toBe(0);
    expect(await strangerFinds('Parked public garage', wall.uuid)).toBe(false);
    expect(await sprayWallQueries.sprayWallByLayout({}, { layoutId: wall.layoutId }, ctxFor(STRANGER))).toBeNull();

    await publishFirst(wall.uuid);

    const published = await visibilityOf(wall.uuid);
    expect(published).toMatchObject({
      is_public: true,
      is_unlisted: false,
      pending_is_public: null,
      pending_is_unlisted: null,
    });
    expect(published.public_photo_key).not.toBeNull();
    expect(publicBucketObjects.has(published.public_photo_key!)).toBe(true);
    expect(await strangerFinds('Parked public garage', wall.uuid)).toBe(true);
  });

  it('holds an unlisted choice made by update until the first publish, and copies nothing public', async () => {
    const wall = await createWall(OWNER, { name: 'Parked unlisted shed' });
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isUnlisted: true } }, ctxFor(OWNER));

    expect(await visibilityOf(wall.uuid)).toMatchObject({
      is_public: false,
      is_unlisted: false,
      pending_is_public: false,
      pending_is_unlisted: true,
      public_photo_key: null,
    });
    // The share link is not live yet: there is nothing behind it to share.
    expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))).toBeNull();

    await publishFirst(wall.uuid);

    expect(await visibilityOf(wall.uuid)).toMatchObject({
      is_public: false,
      is_unlisted: true,
      pending_is_public: null,
      pending_is_unlisted: null,
      public_photo_key: null,
    });
    expect(publicBucketObjects.size).toBe(0);
    expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))).not.toBeNull();
    expect(await strangerFinds('Parked unlisted shed', wall.uuid)).toBe(false);
  });

  it('lets a later private choice clear a parked public one before the first publish', async () => {
    const wall = await createWall(OWNER, { name: 'Changed my mind' });
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: true } }, ctxFor(OWNER));
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: false } }, ctxFor(OWNER));

    const parked = await visibilityOf(wall.uuid);
    expect(parked.pending_is_public).toBeNull();
    expect(parked.pending_is_unlisted).toBeNull();

    await publishFirst(wall.uuid);

    const published = await visibilityOf(wall.uuid);
    expect(published.is_public).toBe(false);
    expect(published.is_unlisted).toBe(false);
    expect(published.public_photo_key).toBeNull();
    expect(await sprayWallQueries.sprayWallByLayout({}, { layoutId: wall.layoutId }, ctxFor(STRANGER))).toBeNull();
  });

  it('refuses a gym admin who states a visibility or hides the location of an unpublished wall', async () => {
    const wall = await createWall(OWNER);
    const gym = await gymWithMember(STRANGER, 'admin');
    await db.update(userBoards).set({ gymId: gym.id }).where(eq(userBoards.uuid, wall.uuid));

    for (const input of [{ isPublic: true }, { isUnlisted: true }, { hideLocation: true }]) {
      await expect(
        sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, ...input } }, ctxFor(STRANGER)),
      ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_VISIBILITY_OWNER_ONLY' } });
    }
    const row = await visibilityOf(wall.uuid);
    expect(row.pending_is_public).toBeNull();
    expect(row.pending_is_unlisted).toBeNull();
    // Everything else on the wall is still theirs to edit.
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, name: 'Gym renamed' } }, ctxFor(STRANGER));
  });

  it("reports pendingVisibility to the wall's owner only, and only until the first publish", async () => {
    const wall = await createWall(OWNER, { isPublic: true });
    const gym = await gymWithMember(STRANGER, 'admin');
    await db.update(userBoards).set({ gymId: gym.id }).where(eq(userBoards.uuid, wall.uuid));

    const pendingFor = async (userId: string) =>
      (
        (await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(userId))) as {
          pendingVisibility: unknown;
        } | null
      )?.pendingVisibility;

    expect(await pendingFor(OWNER)).toEqual({ isPublic: true, isUnlisted: false });
    const mine = (await sprayWallQueries.mySprayWalls({}, {}, ctxFor(OWNER))) as Array<{
      uuid: string;
      pendingVisibility: unknown;
    }>;
    expect(mine.find((row) => row.uuid === wall.uuid)?.pendingVisibility).toEqual({
      isPublic: true,
      isUnlisted: false,
    });
    // The gym admin can read the unfinished wall, and not what it is about to become.
    expect(await sprayWallQueries.sprayWall({}, { uuid: wall.uuid }, ctxFor(STRANGER))).not.toBeNull();
    expect(await pendingFor(STRANGER)).toBeNull();
    expect((await pendingFor(OUTSIDER)) ?? null).toBeNull();

    await publishFirst(wall.uuid);
    expect(await pendingFor(OWNER)).toBeNull();
  });

  it('names, places and links a wall to a nearby public gym in one call, on a wall that had no point', async () => {
    const point = { latitude: 51.5007, longitude: -0.1246 };
    const gym = await gymWithMember(GYM_EDITOR, 'member', point);
    const wall = await createWall(OWNER);

    // Without a point the self-link has nothing to measure from.
    await expect(
      sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, gymUuid: gym.uuid } }, ctxFor(OWNER)),
    ).rejects.toThrow(/not authorized/i);

    const updated = (await sprayWallMutations.updateSprayWall(
      {},
      {
        input: {
          uuid: wall.uuid,
          name: 'The Arches',
          angle: 30,
          gymUuid: gym.uuid,
          locationName: 'Arch 4',
          ...point,
          hideLocation: true,
          isPublic: true,
        },
      },
      ctxFor(OWNER),
    )) as { pendingVisibility: unknown };
    expect(updated.pendingVisibility).toEqual({ isPublic: true, isUnlisted: false });

    const [board] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
    expect(board).toMatchObject({
      name: 'The Arches',
      gymId: gym.id,
      locationName: 'Arch 4',
      latitude: point.latitude,
      longitude: point.longitude,
      hideLocation: true,
      isPublic: false,
    });
    expect(Number(board.angle)).toBe(30);
  });

  describe('gym linking authorization', () => {
    const sourcePoint = { latitude: 47, longitude: 8 };
    const targetPoint = { latitude: 51.5007, longitude: -0.1246 };

    async function gymForLink(
      ownerId: string,
      adminId: string | null,
      point: { latitude: number; longitude: number } | null,
    ): Promise<{ uuid: string; id: number }> {
      const gymUuid = uuidv4();
      const [gym] = await db
        .insert(gyms)
        .values({
          uuid: gymUuid,
          slug: gymUuid,
          name: 'Link authorization gym',
          ownerId,
          isPublic: true,
          latitude: point?.latitude ?? null,
          longitude: point?.longitude ?? null,
        })
        .returning({ uuid: gyms.uuid, id: gyms.id });
      if (adminId != null) {
        await db.insert(gymMembers).values({ gymId: gym.id, userId: adminId, role: 'admin' });
      }
      return gym;
    }

    it.each(['gym owner', 'gym admin', 'spray community leader'] as const)(
      'refuses a source %s self-linking another owner’s wall with injected target coordinates',
      async (editAccess) => {
        const isCommunityLeader = editAccess === 'spray community leader';
        const sourceGym = await gymForLink(
          editAccess === 'gym owner' ? STRANGER : OUTSIDER,
          editAccess === 'gym admin' ? STRANGER : null,
          sourcePoint,
        );
        // B's owner has no role at A and no community role. Reusing A's owner
        // here would accidentally give the target staff edit rights already.
        const targetGym = await gymForLink(GYM_EDITOR, null, targetPoint);
        const wall = isCommunityLeader
          ? (await createPublishedWall(OWNER, { ...sourcePoint, isPublic: true })).wall
          : await createWall(OWNER, sourcePoint);
        await db.update(userBoards).set({ gymId: sourceGym.id }).where(eq(userBoards.uuid, wall.uuid));
        if (isCommunityLeader) {
          await db.insert(communityRoles).values({ userId: STRANGER, role: 'community_leader', boardType: 'spray' });
        }

        // These editors still have ordinary wall-edit access.
        await sprayWallMutations.updateSprayWall(
          {},
          { input: { uuid: wall.uuid, name: 'Allowed source edit' } },
          ctxFor(STRANGER),
        );
        const [beforeLink] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
        expect(beforeLink.name).toBe('Allowed source edit');

        await expect(
          sprayWallMutations.updateSprayWall(
            {},
            { input: { uuid: wall.uuid, gymUuid: targetGym.uuid, name: 'Unauthorized transfer', ...targetPoint } },
            ctxFor(STRANGER),
          ),
        ).rejects.toThrow('Not authorized to link board to this gym');

        const [afterLink] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
        expect(afterLink).toMatchObject({
          ownerId: OWNER,
          gymId: sourceGym.id,
          name: beforeLink.name,
          latitude: beforeLink.latitude,
          longitude: beforeLink.longitude,
        });
        await expect(
          sprayWallMutations.updateSprayWall(
            {},
            { input: { uuid: wall.uuid, name: 'Target staff edit' } },
            ctxFor(GYM_EDITOR),
          ),
        ).rejects.toThrow('Not authorized to update this board');
      },
    );

    it.each(['owner', 'admin'] as const)(
      'lets a non-owner wall editor who is the target gym %s link without coordinates',
      async (targetAccess) => {
        const sourceGym = await gymForLink(OUTSIDER, STRANGER, null);
        const targetGym = await gymForLink(
          targetAccess === 'owner' ? STRANGER : GYM_EDITOR,
          targetAccess === 'admin' ? STRANGER : null,
          null,
        );
        const wall = await createWall(OWNER);
        await db.update(userBoards).set({ gymId: sourceGym.id }).where(eq(userBoards.uuid, wall.uuid));

        await sprayWallMutations.updateSprayWall(
          {},
          { input: { uuid: wall.uuid, gymUuid: targetGym.uuid, name: 'Authorized staff link' } },
          ctxFor(STRANGER),
        );

        const [linkedBoard] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
        expect(linkedBoard).toMatchObject({
          ownerId: OWNER,
          gymId: targetGym.id,
          name: 'Authorized staff link',
          latitude: null,
          longitude: null,
        });
      },
    );
  });

  it('refuses half a point', async () => {
    const wall = await createWall(OWNER);
    await expect(
      sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, latitude: 51.5 } }, ctxFor(OWNER)),
    ).rejects.toThrow(/latitude and longitude go together/);
    await expect(
      sprayWallMutations.updateSprayWall(
        {},
        { input: { uuid: wall.uuid, latitude: null, longitude: -0.12 } },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/latitude and longitude go together/);
  });

  it('applies a parked choice directly when a publish lands while the update waits for the lock', async () => {
    const wall = await createWall(OWNER);
    const versionId = Number(await openDraft(wall.uuid));
    const [wallRow] = await db.select().from(sprayWalls).where(eq(sprayWalls.boardUuid, wall.uuid));

    let releaseLock: () => void = () => {};
    let announceLock: () => void = () => {};
    const lockHeld = new Promise<void>((resolve) => {
      announceLock = resolve;
    });
    const mayPublish = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    // A stand-in publish holding the wall lock: by the time the update gets the
    // lock, the wall it decided to park for has a published version.
    const publish = db.transaction(async (transaction) => {
      await lockWallForWrite(transaction, wallRow.id);
      announceLock();
      await mayPublish;
      await transaction
        .update(sprayWallVersions)
        .set({ status: 'published', publishedAt: new Date() })
        .where(eq(sprayWallVersions.id, versionId));
      await transaction.update(sprayWalls).set({ currentVersionId: versionId }).where(eq(sprayWalls.id, wallRow.id));
    });
    await lockHeld;
    const update = sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: wall.uuid, isPublic: true } },
      ctxFor(OWNER),
    );
    try {
      await vi.waitFor(
        async () => {
          const [lock] = (await db.execute(sql`
            SELECT EXISTS (
              SELECT 1 FROM pg_locks
              WHERE locktype = 'advisory'
                AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
                AND classid = ${SPRAY_WALL_WRITE_LOCK_NAMESPACE}
                AND objid = ${wallRow.id}
                AND objsubid = 2
                AND NOT granted
            ) AS waiting
          `)) as unknown as Array<{ waiting: boolean }>;
          expect(lock.waiting).toBe(true);
        },
        { timeout: 5000 },
      );
    } finally {
      releaseLock();
      await publish;
    }
    await update;

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(true);
    expect(row.pending_is_public).toBeNull();
    expect(row.pending_is_unlisted).toBeNull();
    // The copy skipped for the parked change is made after the commit.
    expect(row.public_photo_key).not.toBeNull();
    expect(publicBucketObjects.has(row.public_photo_key!)).toBe(true);
  });

  it('closes a version-less wall left public when its owner states a choice, and parks the rest', async () => {
    const wall = await createWall(OWNER);
    // What a backend from before #5513 could leave: public, with nothing published.
    await db.update(userBoards).set({ isPublic: true }).where(eq(userBoards.uuid, wall.uuid));
    const climbUuid = uuidv4();
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, is_draft, is_listed)
      VALUES (${climbUuid}, 'spray', ${wall.layoutId}, 'Fanned out', '', true, false)
    `);
    await db.execute(sql`
      INSERT INTO feed_items (recipient_id, actor_id, type, entity_type, entity_id, created_at)
      VALUES (${STRANGER}, ${OWNER}, 'climb', 'climb', ${climbUuid}, now())
    `);

    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isUnlisted: false } }, ctxFor(OWNER));

    expect(await visibilityOf(wall.uuid)).toMatchObject({
      is_public: false,
      is_unlisted: false,
      pending_is_public: true,
      pending_is_unlisted: false,
      public_photo_key: null,
    });
    // Going private retracts what was fanned out, parked or not.
    expect(await db.select().from(feedItems).where(eq(feedItems.entityId, climbUuid))).toHaveLength(0);

    await publishFirst(wall.uuid);

    const published = await visibilityOf(wall.uuid);
    expect(published.is_public).toBe(true);
    expect(published.pending_is_public).toBeNull();
    expect(published.public_photo_key).not.toBeNull();
  });

  it('lets the audience control on an unpublished wall apply directly', async () => {
    const wall = await createWall(OWNER);
    await updateSprayResourcePrivacy(
      wall.uuid,
      { audience: 'public', locationAudience: 'public', inheritFollowers: false },
      ctxFor(OWNER),
    );

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(true);
    expect(row.pending_is_public).toBeNull();
    expect(row.pending_is_unlisted).toBeNull();
    const [policy] = await db.select().from(resourcePrivacy).where(eq(resourcePrivacy.resourceId, wall.uuid));
    expect(policy?.audience).toBe('public');
  });

  it('applies a stated choice directly on an unpublished wall that has an audience policy', async () => {
    // Parking here would leave a private board row under a public policy.
    const wall = await createWall(OWNER);
    await updateSprayResourcePrivacy(
      wall.uuid,
      { audience: 'public', locationAudience: 'public', inheritFollowers: false },
      ctxFor(OWNER),
    );

    await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: wall.uuid, name: 'Policy wall', isPublic: true } },
      ctxFor(OWNER),
    );

    const row = await visibilityOf(wall.uuid);
    expect(row.is_public).toBe(true);
    expect(row.is_unlisted).toBe(false);
    expect(row.pending_is_public).toBeNull();
    expect(row.pending_is_unlisted).toBeNull();
    const [policy] = await db.select().from(resourcePrivacy).where(eq(resourcePrivacy.resourceId, wall.uuid));
    expect(policy?.audience).toBe('public');

    await publishFirst(wall.uuid);
    const published = await visibilityOf(wall.uuid);
    expect(published.is_public).toBe(true);
    expect(published.public_photo_key).not.toBeNull();
  });

  it('lets a gym admin re-state the current hideLocation with an edit', async () => {
    const wall = await createWall(OWNER);
    const gym = await gymWithMember(STRANGER, 'admin');
    await db.update(userBoards).set({ gymId: gym.id }).where(eq(userBoards.uuid, wall.uuid));

    await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: wall.uuid, name: 'Gym edit', hideLocation: false } },
      ctxFor(STRANGER),
    );
    const [board] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
    expect(board).toMatchObject({ name: 'Gym edit', hideLocation: false });
  });

  it('does not let hideLocation: false widen an only_me location policy', async () => {
    const { wall } = await createPublishedWall(OWNER);
    await updateSprayResourcePrivacy(
      wall.uuid,
      { audience: 'invite_only', locationAudience: 'only_me', inheritFollowers: false },
      ctxFor(OWNER),
    );

    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, hideLocation: false } }, ctxFor(OWNER));

    const [board] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
    expect(board.hideLocation).toBe(true);
    const [policy] = await db.select().from(resourcePrivacy).where(eq(resourcePrivacy.resourceId, wall.uuid));
    expect(policy?.locationAudience).toBe('only_me');
  });

  it('clears the point with null coordinates, after which a nearby gym can no longer be self-linked', async () => {
    const point = { latitude: 51.5007, longitude: -0.1246 };
    const gym = await gymWithMember(GYM_EDITOR, 'member', point);
    const wall = await createWall(OWNER, point);

    await sprayWallMutations.updateSprayWall(
      {},
      { input: { uuid: wall.uuid, latitude: null, longitude: null } },
      ctxFor(OWNER),
    );
    const [board] = await db.select().from(userBoards).where(eq(userBoards.uuid, wall.uuid));
    expect(board.latitude).toBeNull();
    expect(board.longitude).toBeNull();

    await expect(
      sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, gymUuid: gym.uuid } }, ctxFor(OWNER)),
    ).rejects.toThrow(/not authorized/i);
  });
});

describe('who may edit a climb on a spray wall: the setter, for 24 hours', () => {
  const REFUSAL = 'You can only update your own climbs';

  /** A climb `setter` set on OWNER's wall. Public unless overridden, so a non-owner can set on it. */
  async function climbSetBy(
    setter: string,
    { isDraft = false, wallOverrides = { isPublic: true } as Record<string, unknown> } = {},
  ) {
    const { wall, holdIds } = await createPublishedWall(OWNER, wallOverrides);
    const saved = (await climbMutations.saveClimb(
      {},
      {
        input: {
          boardType: 'spray',
          layoutId: wall.layoutId,
          name: 'As the setter left it',
          isDraft,
          frames: framesFor(holdIds),
          angle: 40,
          userGrade: '6b/V4',
        },
      },
      ctxFor(setter),
    )) as { uuid: string };
    publishedEvents.length = 0;
    return { wall, holdIds, climbUuid: saved.uuid };
  }

  const rename = (climbUuid: string, editor: string, extra: Record<string, unknown> = {}) =>
    climbMutations.updateClimb(
      {},
      { input: { uuid: climbUuid, boardType: 'spray', name: 'Edited', ...extra } },
      ctxFor(editor),
    );

  async function climbRow(climbUuid: string) {
    const [row] = (await db.execute(sql`
      SELECT c.name, c.user_id, c.setter_username, c.is_draft, c.published_at,
             (SELECT count(*)::int FROM board_climb_revisions r WHERE r.climb_uuid = c.uuid) AS revisions
      FROM board_climbs c WHERE c.uuid = ${climbUuid}
    `)) as unknown as Array<{
      name: string;
      user_id: string;
      setter_username: string;
      is_draft: boolean;
      published_at: string | null;
      revisions: number;
    }>;
    return row;
  }

  /** Link the wall to a gym OWNER owns, with `member` holding `role` in it. */
  async function linkWallToGym(wallUuid: string, member: string, role: 'admin' | 'editor' | 'member') {
    const gymUuid = uuidv4();
    const [gym] = (await db.execute(sql`
      INSERT INTO gyms (uuid, name, slug, owner_id, is_public, created_at, updated_at)
      VALUES (${gymUuid}, 'Spray Gym', ${gymUuid}, ${OWNER}, true, now(), now())
      RETURNING id
    `)) as unknown as Array<{ id: number }>;
    await db.execute(sql`
      INSERT INTO gym_members (gym_id, user_id, role, created_at)
      VALUES (${gym.id}, ${member}, ${role}, now())
    `);
    await db.execute(sql`UPDATE user_boards SET gym_id = ${gym.id} WHERE uuid = ${wallUuid}`);
  }

  it('lets the setter edit inside 24 hours, in place, and refuses them after', async () => {
    const { climbUuid } = await climbSetBy(STRANGER);
    const before = await climbRow(climbUuid);

    await rename(climbUuid, STRANGER);
    const row = await climbRow(climbUuid);
    expect(row).toMatchObject({ name: 'Edited', user_id: STRANGER, is_draft: false });
    // An edit does not restart anything, and it is not recorded as a revision.
    expect(row.published_at).toBe(before.published_at);
    expect(row.revisions).toBe(0);

    // The same 24 hour window every other board has.
    const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    await db.execute(sql`UPDATE board_climbs SET published_at = ${longAgo} WHERE uuid = ${climbUuid}`);
    await expect(rename(climbUuid, STRANGER, { name: 'Too late' })).rejects.toMatchObject({
      extensions: { code: 'CLIMB_EDIT_WINDOW_EXPIRED' },
    });
    expect((await climbRow(climbUuid)).name).toBe('Edited');
  });

  it('refuses the wall owner on another setter’s climb', async () => {
    const { climbUuid } = await climbSetBy(STRANGER);

    await expect(rename(climbUuid, OWNER, { userGrade: '7a/V6' })).rejects.toThrow(REFUSAL);
    await expect(rename(climbUuid, OWNER)).rejects.toMatchObject({ extensions: { code: 'CLIMB_EDIT_NOT_ALLOWED' } });

    expect(await climbRow(climbUuid)).toMatchObject({ name: 'As the setter left it', user_id: STRANGER, revisions: 0 });
    const [stats] = (await db.execute(sql`
      SELECT display_difficulty FROM board_climb_stats WHERE climb_uuid = ${climbUuid}
    `)) as unknown as Array<{ display_difficulty: number }>;
    expect(Number(stats.display_difficulty)).toBe(18);
  });

  it('refuses a gym admin and a gym editor alike', async () => {
    const { wall, climbUuid } = await climbSetBy(STRANGER);
    await linkWallToGym(wall.uuid, GYM_EDITOR, 'editor');
    await expect(rename(climbUuid, GYM_EDITOR)).rejects.toMatchObject({
      extensions: { code: 'CLIMB_EDIT_NOT_ALLOWED' },
    });

    await db.execute(sql`UPDATE gym_members SET role = 'admin' WHERE user_id = ${GYM_EDITOR}`);
    await expect(rename(climbUuid, GYM_EDITOR)).rejects.toThrow(REFUSAL);
    expect(await climbRow(climbUuid)).toMatchObject({ name: 'As the setter left it', revisions: 0 });
  });

  it('refuses a stranger who can see the wall, with the message it always gave', async () => {
    const { climbUuid } = await climbSetBy(OWNER);

    await expect(rename(climbUuid, STRANGER)).rejects.toThrow(REFUSAL);
    await expect(rename(climbUuid, OUTSIDER, { userGrade: '7a/V6' })).rejects.toThrow(REFUSAL);

    expect(await climbRow(climbUuid)).toMatchObject({ name: 'As the setter left it', revisions: 0 });
  });

  it('refuses a stranger on a private wall with the SAME message, not "wall not found"', async () => {
    // The refusal must not say whether the climb's wall exists, or that the uuid
    // belongs to a spray climb on a wall the caller cannot see.
    const { wall, climbUuid } = await climbSetBy(OWNER, { wallOverrides: {} });

    await expect(rename(climbUuid, STRANGER)).rejects.toThrow(REFUSAL);
    // Presenting the wall's uuid buys nothing either: the wall is private, not unlisted.
    await expect(rename(climbUuid, STRANGER, { sprayWallUuid: wall.uuid })).rejects.toThrow(REFUSAL);

    expect(await climbRow(climbUuid)).toMatchObject({ name: 'As the setter left it', revisions: 0 });
  });

  it('refuses a climber who can set on an unlisted wall but cannot edit it', async () => {
    // The share link is the right to SET climbs on the wall. It is not the right
    // to edit other people's.
    const { wall, climbUuid } = await climbSetBy(OWNER, { wallOverrides: { isUnlisted: true } });

    await expect(rename(climbUuid, STRANGER, { sprayWallUuid: wall.uuid })).rejects.toThrow(REFUSAL);
    expect(await climbRow(climbUuid)).toMatchObject({ name: 'As the setter left it', revisions: 0 });
  });

  it('does not let the wall owner touch, or publish, another setter’s draft', async () => {
    const { climbUuid } = await climbSetBy(STRANGER, { isDraft: true });

    await expect(rename(climbUuid, OWNER)).rejects.toThrow(REFUSAL);
    await expect(rename(climbUuid, OWNER, { isDraft: false })).rejects.toThrow(REFUSAL);

    expect(await climbRow(climbUuid)).toMatchObject({
      name: 'As the setter left it',
      user_id: STRANGER,
      is_draft: true,
      published_at: null,
      revisions: 0,
    });
    expect(publishedEvents.filter((event) => event.type === 'climb.created')).toEqual([]);

    // The setter still can, and the wall owner is still refused once it is published.
    await rename(climbUuid, STRANGER, { isDraft: false });
    await expect(rename(climbUuid, OWNER, { name: 'Edited by the owner' })).rejects.toThrow(REFUSAL);
    expect(await climbRow(climbUuid)).toMatchObject({ name: 'Edited', user_id: STRANGER, is_draft: false });
  });

  it('still refuses the setter once the wall is no longer theirs to see', async () => {
    // An edit needs the wall, and a wall that went private answers a non-member
    // "not found" like every other read of it.
    const { wall, climbUuid } = await climbSetBy(STRANGER);
    await sprayWallMutations.updateSprayWall({}, { input: { uuid: wall.uuid, isPublic: false } }, ctxFor(OWNER));

    await expect(rename(climbUuid, STRANGER)).rejects.toThrow(/spray wall could not be found/i);
    // …and the wall owner, who can see it, is not the setter.
    await expect(rename(climbUuid, OWNER)).rejects.toThrow(REFUSAL);
    expect(await climbRow(climbUuid)).toMatchObject({ name: 'As the setter left it', user_id: STRANGER });
  });

  it('refuses collaborators and share-link holders whatever the stored policy says (#6025, retired)', async () => {
    const onPublic = await climbSetBy(STRANGER);
    const onUnlisted = await climbSetBy(OWNER, { wallOverrides: { isUnlisted: true } });
    // The retired setting, as an older app left it. Nothing reads it any more.
    await db.execute(sql`UPDATE spray_walls SET climb_edit_policy = 'collaborators'`);

    await expect(rename(onPublic.climbUuid, OUTSIDER)).rejects.toThrow(REFUSAL);
    await expect(rename(onUnlisted.climbUuid, STRANGER, { sprayWallUuid: onUnlisted.wall.uuid })).rejects.toThrow(
      REFUSAL,
    );
    expect(await climbRow(onPublic.climbUuid)).toMatchObject({ name: 'As the setter left it', revisions: 0 });
    expect(await climbRow(onUnlisted.climbUuid)).toMatchObject({ name: 'As the setter left it', revisions: 0 });
  });
});

describe('draft purpose separates hold editing and photo resets', () => {
  // A reset-purpose draft (a new photo on a published wall) is refused at every
  // door now; spray-wall-hold-lock.test.ts covers those.
  it('refuses to commit a hold-edit draft as a reset, and publishes it as a hold edit', async () => {
    const { wall, versionId } = await createPublishedWall(OWNER);
    const draft = await openHoldEditDraft(wall.uuid, versionId);
    await expect(
      sprayWallMutations.commitSprayWallVersion(
        {},
        { input: { wallUuid: wall.uuid, versionId: draft.id, kept: [], removed: [], added: [] } },
        ctxFor(OWNER),
      ),
    ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_DRAFT_PURPOSE_MISMATCH' } });
    await expect(
      sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: draft.id } }, ctxFor(OWNER)),
    ).resolves.toMatchObject({ id: draft.id, status: 'PUBLISHED' });
  });

  it('recovers the exact uploaded draft without adopting another photo or geometry', async () => {
    // A wall's first photo: the only new photo a wall takes now.
    const wall = await createWall(OWNER);
    const photoId = registerUploadedPhoto(wall.uuid);
    const input = { wallUuid: wall.uuid, photoId, anchors: ANCHORS };
    const original = await sprayWallMutations.createSprayWallVersion({}, { input }, ctxFor(OWNER));
    await expect(sprayWallMutations.createSprayWallVersion({}, { input }, ctxFor(OWNER))).resolves.toMatchObject({
      id: original.id,
    });
    for (const changed of [
      { ...input, photoId: registerUploadedPhoto(wall.uuid) },
      {
        ...input,
        anchors: [
          [10, 0],
          [1200, 0],
          [1200, 900],
          [0, 900],
        ],
      },
    ]) {
      await expect(
        sprayWallMutations.createSprayWallVersion({}, { input: changed }, ctxFor(OWNER)),
      ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_DRAFT_ALREADY_OPEN' } });
    }
  });
});

describe('generated wall looks (sprayWallArt and the background setting)', () => {
  /** Pins on a front-on photo big enough for the quality gate: a 2200 x 1600 frame. */
  const STRAIGHT_ANCHORS: [number, number][] = [
    [100, 100],
    [2300, 100],
    [2300, 1700],
    [100, 1700],
  ];

  type ArtRead = {
    status: string;
    versionNumber: number;
    width: number | null;
    quality: { verdict: string; reason: string; stretch: number | null };
    crop: { url: string; thumbUrl: string | null } | null;
    cutout: { url: string; thumbUrl: string | null } | null;
  } | null;

  async function straightWall(overrides: Record<string, unknown> = {}) {
    const wall = await createWall(OWNER, overrides);
    const photoId = registerUploadedPhoto(wall.uuid, { width: 2400, height: 1800 });
    const version = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, photoId, anchors: STRAIGHT_ANCHORS } },
      ctxFor(OWNER),
    )) as { id: string };
    await sprayWallMutations.upsertSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: version.id, holds: [{ cx: 400, cy: 400, r: 40 }] } },
      ctxFor(OWNER),
    );
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: version.id } }, ctxFor(OWNER));
    return { wall, versionId: version.id };
  }

  const readArt = (uuid: string, userId: string | null, version?: number) =>
    sprayWallQueries.sprayWallArt({}, { uuid, version }, ctxFor(userId)) as Promise<ArtRead>;

  async function versionArt(versionId: string) {
    const [row] = await db
      .select({ art: sprayWallVersions.art })
      .from(sprayWallVersions)
      .where(eq(sprayWallVersions.id, Number(versionId)));
    return row.art;
  }

  const AURA = {
    mode: 'aura',
    boardsesh: {
      glowFalloff: 'plateau',
      glowReach: 1.4,
      plateauShare: 0.5,
      veil: 'custom',
      veilOpacity: 0.45,
      markStyle: 'glow-fill',
      fillOpacity: 0.6,
      softDisc: false,
      smallHoldBoost: true,
      ledDots: true,
      roleGlyphs: false,
      thumbnailStyle: 'fill',
      holdShape: 'silhouette',
    },
  } as const;

  const setLook = (uuid: string, renderSettings: unknown) =>
    sprayWallMutations.setSprayWallRenderSettings({}, { input: { uuid, renderSettings } }, ctxFor(OWNER)) as Promise<{
      renderSettings: unknown;
    }>;

  it('refuses art at publish for a photo the gate fails, and says why', async () => {
    // ANCHORS make an 800 x 620 frame: under the 1000 px short edge.
    const { wall, versionId } = await createPublishedWall(OWNER);
    expect(await versionArt(versionId)).toMatchObject({ status: 'refused', error: 'small-frame' });

    const art = await readArt(wall.uuid, OWNER);
    expect(art).toMatchObject({ status: 'REFUSED', quality: { verdict: 'FAIL', reason: 'small-frame' } });
    expect(art?.crop).toBeNull();
  });

  it('reads a front-on wall as GOOD with no art yet when no queue is running', async () => {
    const { wall, versionId } = await straightWall();
    // No job queue in this file, so nothing was queued and nothing was written.
    expect(await versionArt(versionId)).toBeNull();
    const art = await readArt(wall.uuid, OWNER);
    expect(art).toMatchObject({ status: 'NONE', versionNumber: 1, quality: { verdict: 'GOOD', reason: 'ok' } });
    expect(art?.quality.stretch).toBeCloseTo(1, 5);
  });

  it('presigns both images and their thumbnails once the art is ready', async () => {
    const { wall, versionId } = await straightWall();
    const { sprayWallArtKeys } = await import('../lib/spray-wall-art');
    const { ART_RECIPE } = await import('@boardsesh/spray-wall-geometry');
    const keys = sprayWallArtKeys(wall.uuid, Number(versionId));
    expect(keys.cropKey).toBe(`spray-walls/${wall.uuid}/art/${versionId}-r${ART_RECIPE}-crop.jpg`);
    await db
      .update(sprayWallVersions)
      .set({
        art: {
          recipe: ART_RECIPE,
          status: 'ready',
          width: 2048,
          height: 1489,
          ...keys,
          quality: { stretch: 1, verdict: 'good' },
          error: null,
        },
      })
      .where(eq(sprayWallVersions.id, Number(versionId)));

    const art = await readArt(wall.uuid, OWNER);
    expect(art).toMatchObject({ status: 'READY', width: 2048 });
    expect(art?.crop?.url).toContain(keys.cropKey);
    expect(art?.crop?.thumbUrl).toContain(`${keys.cropKey}@280.jpg`);
    expect(art?.cutout?.url).toContain(keys.cutoutKey);
    expect(art?.cutout?.thumbUrl).toContain(`${keys.cutoutKey}@280.webp`);

    // Art from an older recipe is not served.
    await db
      .update(sprayWallVersions)
      .set({ art: { ...(await versionArt(versionId))!, recipe: ART_RECIPE - 1 } })
      .where(eq(sprayWallVersions.id, Number(versionId)));
    expect((await readArt(wall.uuid, OWNER))?.status).toBe('NONE');
  });

  it('follows the photo’s visibility: nothing for a stranger on a private wall, nothing for a draft', async () => {
    const { wall } = await straightWall();
    expect(await readArt(wall.uuid, STRANGER)).toBeNull();
    expect(await readArt(wall.uuid, null)).toBeNull();

    const { wall: shared } = await straightWall({ isUnlisted: true });
    expect((await readArt(shared.uuid, STRANGER))?.status).toBe('NONE');
    // Version 2 does not exist; a draft would be null for a non-editor the same way.
    expect(await readArt(shared.uuid, STRANGER, 2)).toBeNull();
  });

  it('stores a generated background on a wall that passes the gate', async () => {
    const { wall } = await straightWall();
    const look = { ...AURA, background: 'wall-crop' };
    expect((await setLook(wall.uuid, look)).renderSettings).toEqual(look);
    expect((await setLook(wall.uuid, { ...AURA, background: 'hold-cutouts' })).renderSettings).toMatchObject({
      background: 'hold-cutouts',
    });
  });

  it('refuses a generated background when the photo fails the gate, but always allows the photo', async () => {
    const { wall } = await createPublishedWall(OWNER);
    await expect(setLook(wall.uuid, { ...AURA, background: 'wall-crop' })).rejects.toMatchObject({
      extensions: { code: 'SPRAY_WALL_ART_NOT_AVAILABLE', reason: 'small-frame' },
    });
    expect((await setLook(wall.uuid, { ...AURA, background: 'photo' })).renderSettings).toMatchObject({
      background: 'photo',
    });
  });

  it('hands a draft’s art to its editor and to nobody else', async () => {
    const { wall, versionId } = await straightWall({ isUnlisted: true });
    // A hold-edit draft on the published photo: the only draft a published wall
    // takes now that a new photo there is refused.
    await openHoldEditDraft(wall.uuid, versionId);

    // The stranger can read the unlisted wall's published art, not the draft's.
    expect((await readArt(wall.uuid, STRANGER, 1))?.status).toBe('NONE');
    expect(await readArt(wall.uuid, STRANGER, 2)).toBeNull();
    expect(await readArt(wall.uuid, null, 2)).toBeNull();
    expect(await readArt(wall.uuid, OWNER, 2)).toMatchObject({ versionNumber: 2, status: 'NONE' });
  });

  it('reads a pending run past the job deadline as FAILED, and a fresh one as PENDING', async () => {
    const { wall, versionId } = await straightWall();
    const { ART_RECIPE } = await import('@boardsesh/spray-wall-geometry');
    const pendingAt = async (requestedAt: string) => {
      await db
        .update(sprayWallVersions)
        .set({
          art: {
            recipe: ART_RECIPE,
            status: 'pending',
            width: null,
            height: null,
            cropKey: null,
            cutoutKey: null,
            quality: { stretch: 1, verdict: 'good' },
            error: null,
            requestedAt,
          },
        })
        .where(eq(sprayWallVersions.id, Number(versionId)));
      return (await readArt(wall.uuid, OWNER))?.status;
    };
    expect(await pendingAt(new Date().toISOString())).toBe('PENDING');
    expect(await pendingAt(new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString())).toBe('FAILED');
  });

  it('keeps the stored background when an older client saves a look without one', async () => {
    const { wall } = await straightWall();
    await setLook(wall.uuid, { ...AURA, background: 'hold-cutouts' });

    // `{ mode, boardsesh }` only: what every client before this field sends.
    const classic = { ...AURA, mode: 'classic' };
    expect((await setLook(wall.uuid, classic)).renderSettings).toEqual({ ...classic, background: 'hold-cutouts' });

    // An explicit photo still switches back, and null still clears everything.
    expect((await setLook(wall.uuid, { ...AURA, background: 'photo' })).renderSettings).toMatchObject({
      background: 'photo',
    });
    expect((await setLook(wall.uuid, null)).renderSettings).toBeNull();
  });

  it('refuses a background name it does not know', async () => {
    const { wall } = await straightWall();
    await expect(setLook(wall.uuid, { ...AURA, background: 'blurred' })).rejects.toThrow(/background/);
  });
});

describe('distinct spray hold usage summary (#8108)', () => {
  async function insertUsageClimb(
    layoutId: number,
    holdIds: number[],
    overrides: Partial<typeof boardClimbs.$inferInsert> = {},
  ): Promise<string> {
    const climbUuid = uuidv4();
    await db.insert(boardClimbs).values({
      uuid: climbUuid,
      boardType: 'spray',
      layoutId,
      name: 'Hold usage fixture',
      isDraft: false,
      isListed: true,
      ...overrides,
    });
    await db.insert(boardClimbHolds).values(
      holdIds.map((holdId) => ({
        boardType: 'spray',
        climbUuid,
        holdId,
        frameNumber: 0,
        holdState: 'HAND',
      })),
    );
    return climbUuid;
  }

  it('counts the original three affected holds and remix four as two climbs', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    const draft = await openHoldEditDraft(wall.uuid, versionId);
    const [fourth] = (await sprayWallMutations.upsertSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: draft.id, holds: [{ cx: 620, cy: 460, r: 18 }] } },
      ctxFor(OWNER),
    )) as Array<{ id: number }>;
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: draft.id } }, ctxFor(OWNER));

    const affectedIds = [...holdIds, fourth.id];
    await insertUsageClimb(wall.layoutId, holdIds, { name: 'Original' });
    await insertUsageClimb(wall.layoutId, affectedIds, { name: 'Remix' });
    await insertUsageClimb(wall.layoutId, affectedIds, { isDraft: true, isListed: false });
    await insertUsageClimb(wall.layoutId, affectedIds, { isHidden: true });
    await insertUsageClimb(wall.layoutId, affectedIds, { isListed: false });
    await insertUsageClimb(wall.layoutId, affectedIds, { retiredByReset: true });

    const { wall: anotherWall, holdIds: anotherHoldIds } = await createPublishedWall(OWNER);
    await insertUsageClimb(anotherWall.layoutId, anotherHoldIds);

    const summary = await sprayWallQueries.sprayWallHoldUsageSummary(
      {},
      { wallUuid: wall.uuid, holdIds: [...affectedIds, ...anotherHoldIds, ...affectedIds] },
      ctxFor(OWNER),
    );
    expect(summary).toEqual({ publishedClimbCount: 2, draftClimbCount: 1 });

    const perHold = await sprayWallQueries.sprayWallHoldUsage(
      {},
      { wallUuid: wall.uuid, holdIds: affectedIds },
      ctxFor(OWNER),
    );
    expect(perHold.reduce((total, hold) => total + hold.publishedClimbCount, 0)).toBe(7);
  });

  it('counts one climb once when its holds span the former 500-hold boundary', async () => {
    const { wall, holdIds } = await createPublishedWall(OWNER);
    await insertUsageClimb(wall.layoutId, holdIds);
    const unusedIds = Array.from({ length: 1497 }, (_, index) => 100_000 + index);
    const requestedIds = [holdIds[0], ...unusedIds.slice(0, 499), holdIds[1], ...unusedIds.slice(499), holdIds[2]];
    expect(
      await sprayWallQueries.sprayWallHoldUsageSummary(
        {},
        { wallUuid: wall.uuid, holdIds: requestedIds },
        ctxFor(OWNER),
      ),
    ).toEqual({ publishedClimbCount: 1, draftClimbCount: 0 });
    await expect(
      sprayWallQueries.sprayWallHoldUsageSummary(
        {},
        { wallUuid: wall.uuid, holdIds: [...requestedIds, 200_000] },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow();
  });

  it('returns zero for no requested holds, after checking edit access', async () => {
    const { wall } = await createPublishedWall(OWNER);
    expect(
      await sprayWallQueries.sprayWallHoldUsageSummary({}, { wallUuid: wall.uuid, holdIds: [] }, ctxFor(OWNER)),
    ).toEqual({ publishedClimbCount: 0, draftClimbCount: 0 });
    for (const viewer of [null, STRANGER]) {
      await expect(
        sprayWallQueries.sprayWallHoldUsageSummary({}, { wallUuid: wall.uuid, holdIds: [] }, ctxFor(viewer)),
      ).rejects.toThrow();
    }
    await db.update(sprayWalls).set({ archivedAt: new Date() }).where(eq(sprayWalls.layoutId, wall.layoutId));
    await expect(
      sprayWallQueries.sprayWallHoldUsageSummary({}, { wallUuid: wall.uuid, holdIds: [] }, ctxFor(OWNER)),
    ).rejects.toMatchObject({ extensions: { code: 'SPRAY_WALL_ARCHIVED' } });
  });
});

describe('published climbs follow hold refinements (#8108)', () => {
  const save = async (layoutId: number, name: string, frames: string, isDraft = false) =>
    (await climbMutations.saveClimb(
      {},
      {
        input: { boardType: 'spray', layoutId, name, frames, isDraft, angle: 40 },
      },
      ctxFor(OWNER),
    )) as { uuid: string };

  const readClimb = async (uuid: string) => {
    const [climb] = await db.select().from(boardClimbs).where(eq(boardClimbs.uuid, uuid));
    return climb;
  };

  const refine = async (wallUuid: string, versionId: string, holdId: number, cx = 125) => {
    const [successor] = (await sprayWallMutations.upsertSprayWallHolds(
      {},
      {
        input: { wallUuid, versionId, holds: [{ id: holdId, cx, cy: 130, r: 22 }] },
      },
      ctxFor(OWNER),
    )) as Array<{ id: number }>;
    return successor.id;
  };

  it('keeps draft changes isolated, then updates both climbs without losing ticks or grades', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    const original = await save(wall.layoutId, 'Original', framesFor(holdIds));
    const remixFrames = `p${holdIds[0]}r1p${holdIds[1]}r4p${holdIds[2]}r3`;
    const remix = await save(wall.layoutId, 'Remix', remixFrames);
    const draftClimb = await save(wall.layoutId, 'Unpublished draft', framesFor(holdIds.slice(0, 2)), true);
    await tickMutations.saveTick(
      {},
      {
        input: {
          climbUuid: original.uuid,
          boardType: 'spray',
          angle: 40,
          status: 'send',
          attemptCount: 2,
          isMirror: false,
          isBenchmark: false,
          comment: 'Still the same climb',
          climbedAt: new Date().toISOString(),
          userGrade: '6b/V4',
        },
      },
      ctxFor(OWNER),
    );
    await resetClimbStatsPublisherForTests();
    const ticksBefore = await db.execute(sql`SELECT * FROM boardsesh_ticks WHERE climb_uuid = ${original.uuid}`);
    const statsBefore = await db.execute(sql`SELECT * FROM board_climb_stats WHERE climb_uuid = ${original.uuid}`);
    const originalBefore = await readClimb(original.uuid);
    const edit = await openHoldEditDraft(wall.uuid, versionId);
    const successor = await refine(wall.uuid, edit.id, holdIds[0]);
    const [storedSuccessor] = await db.select().from(sprayWallHolds).where(eq(sprayWallHolds.holdId, successor));
    expect(storedSuccessor.isRefinement).toBe(true);
    expect((await readClimb(original.uuid)).frames).toBe(originalBefore.frames);
    const published = (await sprayWallQueries.sprayWallRenderData({}, { uuid: wall.uuid }, ctxFor(OWNER))) as {
      holds: Array<{ id: number; cx: number }>;
    };
    expect(published.holds.find(({ id }) => id === holdIds[0])?.cx).toBe(100);
    expect(published.holds.some(({ id }) => id === successor)).toBe(false);

    // A repeated save of this draft's successor keeps its refinement lineage.
    expect(await refine(wall.uuid, edit.id, successor, 135)).toBe(successor);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: edit.id } }, ctxFor(OWNER));
    const { fingerprintFromHolds } = await import('@boardsesh/kilter-sync/sync');
    const { parseFramesToHoldEntries } = await import('@boardsesh/db/queries');
    for (const climb of [original, remix, draftClimb]) {
      const after = await readClimb(climb.uuid);
      const resolvePrevious = () => {
        if (climb.uuid === remix.uuid) {
          return remixFrames;
        }
        if (climb.uuid === draftClimb.uuid) {
          return framesFor(holdIds.slice(0, 2));
        }
        return framesFor(holdIds);
      };
      const previous = resolvePrevious();
      expect(after.frames).toBe(previous.replace(`p${holdIds[0]}r`, `p${successor}r`));
      expect(after.missingHoldCount).toBe(0);
      expect(after.holdFingerprint).toBe(fingerprintFromHolds(parseFramesToHoldEntries('spray', after.frames)));
      expect(after.compatibleSizeIds).toEqual([wall.layoutId]);
      expect(after.requiredSetIds).toEqual([1]);
      expect(after.edgeLeft).toBe(135);
      const membership = await db.select().from(boardClimbHolds).where(eq(boardClimbHolds.climbUuid, climb.uuid));
      expect(membership.map(({ holdId }) => holdId)).toContain(successor);
      expect(membership.map(({ holdId }) => holdId)).not.toContain(holdIds[0]);
      expect(membership.find(({ holdId }) => holdId === successor)?.holdState).toBe('STARTING');
    }
    expect((await readClimb(original.uuid)).syncSeq).toBeGreaterThan(originalBefore.syncSeq);
    expect(await db.execute(sql`SELECT * FROM boardsesh_ticks WHERE climb_uuid = ${original.uuid}`)).toEqual(
      ticksBefore,
    );
    expect(await db.execute(sql`SELECT * FROM board_climb_stats WHERE climb_uuid = ${original.uuid}`)).toEqual(
      statsBefore,
    );
    const historical = (await sprayWallQueries.sprayWallRenderData(
      {},
      { uuid: wall.uuid, version: 1 },
      ctxFor(OWNER),
    )) as {
      holds: Array<{ id: number; cx: number }>;
    };
    expect(historical.holds.find(({ id }) => id === holdIds[0])?.cx).toBe(100);
  });

  it('does not change a climb when its refinement draft is discarded', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    const climb = await save(wall.layoutId, 'Keep the original', framesFor(holdIds));
    const before = await readClimb(climb.uuid);
    const edit = await openHoldEditDraft(wall.uuid, versionId);
    await refine(wall.uuid, edit.id, holdIds[0]);
    await sprayWallMutations.discardSprayWallVersion({}, { input: { versionId: edit.id } }, ctxFor(OWNER));
    expect(await readClimb(climb.uuid)).toEqual(before);
  });

  it('warns about deleting a saved refinement and leaves its climb missing after publish', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    const climb = await save(wall.layoutId, 'Actually removed', framesFor(holdIds));
    const edit = await openHoldEditDraft(wall.uuid, versionId);
    const successor = await refine(wall.uuid, edit.id, holdIds[0]);
    expect(
      await sprayWallQueries.sprayWallHoldUsage({}, { wallUuid: wall.uuid, holdIds: [successor] }, ctxFor(OWNER)),
    ).toEqual([{ holdId: successor, publishedClimbCount: 1, draftClimbCount: 0 }]);
    expect(
      await sprayWallQueries.sprayWallHoldUsageSummary(
        {},
        { wallUuid: wall.uuid, holdIds: [successor] },
        ctxFor(OWNER),
      ),
    ).toEqual({ publishedClimbCount: 1, draftClimbCount: 0 });
    await sprayWallMutations.removeSprayWallHolds(
      {},
      {
        input: { wallUuid: wall.uuid, versionId: edit.id, holdIds: [successor] },
      },
      ctxFor(OWNER),
    );
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: edit.id } }, ctxFor(OWNER));
    expect((await readClimb(climb.uuid)).frames).toBe(framesFor(holdIds));
    expect((await readClimb(climb.uuid)).missingHoldCount).toBe(1);
  });

  it('keeps explicit physical remove/add moves distinct from a drawing refinement', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    const climb = await save(wall.layoutId, 'Physical move', framesFor(holdIds));
    const edit = await openHoldEditDraft(wall.uuid, versionId);
    await sprayWallMutations.removeSprayWallHolds(
      {},
      {
        input: { wallUuid: wall.uuid, versionId: edit.id, holdIds: [holdIds[0]] },
      },
      ctxFor(OWNER),
    );
    const [moved] = (await sprayWallMutations.upsertSprayWallHolds(
      {},
      {
        input: {
          wallUuid: wall.uuid,
          versionId: edit.id,
          holds: [{ cx: 170, cy: 200, r: 22, movedFromHoldId: holdIds[0] }],
        },
      },
      ctxFor(OWNER),
    )) as Array<{ id: number }>;
    const [stored] = await db.select().from(sprayWallHolds).where(eq(sprayWallHolds.holdId, moved.id));
    expect(stored.isRefinement).toBe(false);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: edit.id } }, ctxFor(OWNER));
    expect((await readClimb(climb.uuid)).frames).toBe(framesFor(holdIds));
    expect((await readClimb(climb.uuid)).missingHoldCount).toBe(1);
  });

  it('follows refinements across publications and refuses stale offline frames without changing climbs', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    const climb = await save(wall.layoutId, 'Repeated refinement', framesFor(holdIds));
    const firstDraft = await openHoldEditDraft(wall.uuid, versionId);
    const firstSuccessor = await refine(wall.uuid, firstDraft.id, holdIds[0]);
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: firstDraft.id } }, ctxFor(OWNER));
    const secondDraft = await openHoldEditDraft(wall.uuid, firstDraft.id);
    const secondSuccessor = await refine(wall.uuid, secondDraft.id, firstSuccessor, 145);
    expect(
      await sprayWallQueries.sprayWallHoldUsageSummary(
        {},
        {
          wallUuid: wall.uuid,
          holdIds: [secondSuccessor],
        },
        ctxFor(OWNER),
      ),
    ).toEqual({ publishedClimbCount: 1, draftClimbCount: 0 });
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: secondDraft.id } }, ctxFor(OWNER));
    const current = await readClimb(climb.uuid);
    expect(current.frames).toBe(framesFor([secondSuccessor, ...holdIds.slice(1)]));
    expect(current.missingHoldCount).toBe(0);
    await expect(
      climbMutations.updateClimb(
        {},
        {
          input: {
            uuid: climb.uuid,
            boardType: 'spray',
            frames: framesFor(holdIds),
          },
        },
        ctxFor(OWNER),
      ),
    ).rejects.toThrow(/not on this wall/i);
    expect(await readClimb(climb.uuid)).toEqual(current);
    await expect(save(wall.layoutId, 'Stale offline create', framesFor(holdIds))).rejects.toThrow(/not on this wall/i);
    expect(await readClimb(climb.uuid)).toEqual(current);
  });

  it('publishes safely when a draft climb is deleted after the affected-climb read', async () => {
    const { wall, versionId, holdIds } = await createPublishedWall(OWNER);
    const doomed = await save(wall.layoutId, 'Delete this draft', framesFor(holdIds), true);
    const edit = await openHoldEditDraft(wall.uuid, versionId);
    await refine(wall.uuid, edit.id, holdIds[0]);
    const locked = createBarrier();
    const deleteNow = createBarrier();
    const deletion = db.transaction(async (tx) => {
      await tx.select().from(boardClimbs).where(eq(boardClimbs.uuid, doomed.uuid)).for('update');
      locked.release();
      await deleteNow.promise;
      await tx.delete(boardClimbs).where(eq(boardClimbs.uuid, doomed.uuid));
    });
    handleLater(deletion);
    await locked.promise;
    const publish = sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: edit.id } }, ctxFor(OWNER));
    handleLater(publish);
    try {
      // The publish read the draft, then waits to UPDATE its locked row. Deleting
      // it now makes UPDATE return no row; no orphan membership may be inserted.
      await vi.waitFor(
        async () => {
          const waiting = await db.execute(sql`SELECT pid FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid()
            AND wait_event_type = 'Lock' AND query LIKE 'update "board_climbs"%'`);
          expect(waiting.length).toBeGreaterThan(0);
        },
        { timeout: 3000, interval: 20 },
      );
    } finally {
      deleteNow.release();
    }
    await deletion;
    await expect(publish).resolves.toMatchObject({ status: 'PUBLISHED' });
    expect(await readClimb(doomed.uuid)).toBeUndefined();
  });
});

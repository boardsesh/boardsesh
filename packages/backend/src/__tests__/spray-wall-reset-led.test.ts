import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { v4 as uuidv4 } from 'uuid';
import { sql } from 'drizzle-orm';
import {
  buildSprayLedMapping,
  createWiring,
  DEFAULT_TNUT_CORNERS,
  generateLedPositions,
  generateTnutGrid,
  readTnutLayout,
  setHoldLedLink,
  setTnutLedLink,
  setWiringInitialSkip,
  sprayLedCalibrationKey,
  SPRAY_LED_RESET_REVIEW_KEY,
  type Quad,
  type TnutLayout,
} from '@boardsesh/spray-wall-geometry';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { retryFixtureReset } from './helpers/retry-fixture-reset';

const { storedPhotoMetadata } = vi.hoisted(() => ({
  storedPhotoMetadata: new Map<string, { width: string; height: string }>(),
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
  getS3ObjectMetadataStrict: vi.fn(async (_bucket: string, key: string) => {
    const metadata = storedPhotoMetadata.get(key);
    return metadata ? { contentType: 'image/jpeg', contentLength: 1024, lastModified: new Date(), metadata } : null;
  }),
  uploadToS3: vi.fn(async (_bucket: string, _body: Buffer, key: string) => ({ key })),
  copyObjectBetweenBuckets: vi.fn(
    async (_source: string, sourceKey: string, _destination: string, destinationKey: string) =>
      storedPhotoMetadata.has(sourceKey) ? { key: destinationKey } : null,
  ),
  deleteFromS3: vi.fn(async () => undefined),
  getPublicUrl: vi.fn((_bucket: string, key: string) => `https://media.example/${key}`),
}));

vi.mock('../events', () => ({
  publishSocialEvent: vi.fn(async () => undefined),
}));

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
const { sprayWallQueries, sprayWallMutations } = await import('../graphql/resolvers/board/spray-walls');
const { sprayWallPhotoKey } = await import('../handlers/spray-wall-photos');
const { sprayWallLedSetupQueries, sprayWallLedSetupMutations } =
  await import('../graphql/resolvers/board/spray-wall-led-setup');

const OWNER = 'reset-led-owner';
const ctx = {
  connectionId: 'conn-reset-led-owner',
  isAuthenticated: true,
  userId: OWNER,
} as unknown as ConnectionContext;

const SOURCE_ANCHORS: Quad = [
  [100, 100],
  [900, 100],
  [900, 700],
  [100, 700],
];
const TARGET_ANCHORS: Quad = [
  [200, 120],
  [1000, 120],
  [1000, 720],
  [200, 720],
];

const settings = {
  controllerType: 'wled',
  controllerUrl: 'http://wled.local',
  enabled: true,
  brightness: 127,
  autoOffMinutes: 30,
};

const save = (boardUuid: string, fields: Record<string, unknown>) =>
  sprayWallLedSetupMutations.saveSprayWallLedSetup({}, { input: { boardUuid, ...fields } }, ctx);
const read = (boardUuid: string) => sprayWallLedSetupQueries.sprayWallLedSetup({}, { boardUuid }, ctx);
const reset = (wallUuid: string) =>
  sprayWallMutations.resetSprayWall({}, { input: { wallUuid } }, ctx) as Promise<{ uuid: string }>;

async function publish(wallUuid: string, anchors: Quad | null = SOURCE_ANCHORS) {
  const photoId = uuidv4();
  storedPhotoMetadata.set(sprayWallPhotoKey(wallUuid, photoId), { width: '1200', height: '900' });
  const version = (await sprayWallMutations.createSprayWallVersion(
    {},
    { input: { wallUuid, photoId, anchors } },
    ctx,
  )) as { id: string };
  await sprayWallMutations.upsertSprayWallHolds(
    {},
    {
      input: {
        wallUuid,
        versionId: version.id,
        holds: [
          { cx: 400, cy: 300, r: 30 },
          { cx: 100, cy: 120, r: 24 },
          { cx: 600, cy: 450, r: 18 },
        ],
      },
    },
    ctx,
  );
  await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: version.id } }, ctx);
  const render = await sprayWallQueries.sprayWallRenderData({}, { uuid: wallUuid }, ctx);
  if (!render) {
    throw new Error('Expected published wall geometry');
  }
  const frame = { width: render.boardWidth, height: render.boardHeight };
  return {
    frame,
    photoKey: sprayLedCalibrationKey(frame, render.homography),
    holds: render.holds.map(({ id, cx, cy, r, outline }) => ({ id, cx, cy, r, outline })),
  };
}

async function createPublishedWall() {
  const wall = (await sprayWallMutations.createSprayWall(
    {},
    { input: { name: 'Reset LED test wall', angle: 40 } },
    ctx,
  )) as { uuid: string };
  return { ...wall, ...(await publish(wall.uuid)) };
}

function wiredLayout(photoKey: string): TnutLayout {
  const layout: TnutLayout = {
    version: 1,
    pattern: 'grid',
    rows: 3,
    columns: 3,
    firstRowOffset: false,
    corners: DEFAULT_TNUT_CORNERS,
    columnConvention: 'all',
    holes: [],
    ledPlacement: 'center',
    photoKey,
  };
  layout.holes = generateTnutGrid({ ...layout, pattern: 'grid' });
  layout.ledPositions = generateLedPositions(layout);
  layout.wiring = setWiringInitialSkip(createWiring(layout.ledPositions, 'horizontal', 'tl', layout), 2);
  return setTnutLedLink(layout, 4, [layout.ledPositions[0].id]);
}

beforeEach(async () => {
  await retryFixtureReset(async () =>
    db.execute(sql`
      TRUNCATE TABLE "spray_walls", "user_boards", "gym_members", "gyms",
                     "board_climbs", "board_climb_holds", "board_climb_stats",
                     "board_layouts", "board_product_sizes", "board_product_sizes_layouts_sets",
                     "board_holes", "board_placements"
      RESTART IDENTITY CASCADE
    `),
  );
  await db.execute(sql`ALTER SEQUENCE spray_wall_catalog_id_seq RESTART WITH 1`);
  await db.execute(sql`ALTER SEQUENCE spray_hold_catalog_id_seq RESTART WITH 1`);
  await db.execute(sql`
    INSERT INTO "users" (id, email, name, created_at, updated_at)
    VALUES (${OWNER}, ${OWNER + '@test.com'}, 'Reset LED owner', now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
  storedPhotoMetadata.clear();
});

describe('LED setup on a published reset replacement', () => {
  it('copies the latest setup on publish, maps new holds and leaves the archive unchanged', async () => {
    const source = await createPublishedWall();
    const layout = wiredLayout(source.photoKey);
    const center = source.holds.find((hold) => hold.cx === 400)!;
    const legacy = source.holds.find((hold) => hold.cx === 100)!;
    const configured = setHoldLedLink(layout, legacy.id, [layout.ledPositions![0].id]);
    await save(source.uuid, { ...settings, layout: configured });

    const clone = await reset(source.uuid);
    await expect(read(clone.uuid)).resolves.toMatchObject({ setup: null });
    const latest = await save(source.uuid, { brightness: 90 });
    const target = await publish(clone.uuid, TARGET_ANCHORS);
    expect(target.photoKey).not.toBe(source.photoKey);

    const copied = (await read(clone.uuid))?.setup;
    expect(copied).toMatchObject({
      ...settings,
      brightness: 90,
      boardUuid: clone.uuid,
      layout: {
        photoKey: target.photoKey,
        holes: layout.holes,
        ledPositions: layout.ledPositions,
        wiring: layout.wiring,
        tnutLeds: layout.tnutLeds,
        holdLeds: [],
        holdAboveLeds: [],
      },
    });
    const carried = readTnutLayout(copied?.layout);
    if (!carried) {
      throw new Error('Expected a valid carried LED layout');
    }
    const replacement = target.holds.find((hold) => hold.cx === 400)!;
    expect(replacement.id).not.toBe(center.id);
    expect(buildSprayLedMapping(carried, target.frame, target.holds).holds).toContainEqual(
      expect.objectContaining({ holdId: replacement.id, indices: [2] }),
    );
    await expect(read(source.uuid)).resolves.toEqual({ viewerCanEdit: false, setup: latest });
  });

  it('rejects a source LED save if the replacement publishes between lookup and lock', async () => {
    const source = await createPublishedWall();
    const original = await save(source.uuid, settings);
    const clone = await reset(source.uuid);

    // Let publish commit after the save read a live wall, before its transaction starts.
    const realTransaction = db.transaction.bind(db);
    const publishFirst = vi.spyOn(db, 'transaction').mockImplementationOnce(async (work, config) => {
      await publish(clone.uuid);
      return realTransaction(work, config);
    });
    try {
      await expect(save(source.uuid, { brightness: 51 })).rejects.toMatchObject({
        extensions: { code: 'SPRAY_WALL_ARCHIVED' },
      });
    } finally {
      publishFirst.mockRestore();
    }

    await expect(read(source.uuid)).resolves.toEqual({ viewerCanEdit: false, setup: original });
    expect((await read(clone.uuid))?.setup).toMatchObject({ ...settings, boardUuid: clone.uuid, layout: null });
  });

  it('retains the physical layout for review when the replacement has no corners', async () => {
    const source = await createPublishedWall();
    const layout = wiredLayout(source.photoKey);
    await save(source.uuid, { ...settings, layout });
    const clone = await reset(source.uuid);
    await publish(clone.uuid, null);

    expect((await read(clone.uuid))?.setup).toMatchObject({
      ...settings,
      layout: {
        photoKey: SPRAY_LED_RESET_REVIEW_KEY,
        holes: layout.holes,
        ledPositions: layout.ledPositions,
        wiring: layout.wiring,
        tnutLeds: layout.tnutLeds,
      },
    });
  });

  it('preserves controller-only settings, including a disabled setup', async () => {
    const source = await createPublishedWall();
    await save(source.uuid, { ...settings, enabled: false });
    const clone = await reset(source.uuid);
    await publish(clone.uuid);
    expect((await read(clone.uuid))?.setup).toMatchObject({ ...settings, enabled: false, layout: null });
  });

  it('does not replace settings explicitly saved on the unfinished clone', async () => {
    const source = await createPublishedWall();
    await save(source.uuid, settings);
    const clone = await reset(source.uuid);
    const ownSetup = await save(clone.uuid, { ...settings, controllerUrl: 'http://other.local', brightness: 51 });
    await publish(clone.uuid);
    expect((await read(clone.uuid))?.setup).toEqual(ownSetup);
  });

  it('does not invent a setup for a wall that has none', async () => {
    const source = await createPublishedWall();
    const clone = await reset(source.uuid);
    await publish(clone.uuid);
    await expect(read(clone.uuid)).resolves.toMatchObject({ setup: null });
  });
});

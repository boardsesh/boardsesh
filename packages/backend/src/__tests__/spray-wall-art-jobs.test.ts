import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import postgres from 'postgres';
import sharp from 'sharp';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, sql } from 'drizzle-orm';
import { PgBoss } from 'pg-boss';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vite-plus/test';
import { v4 as uuidv4 } from 'uuid';
import { SPRAY_WALL_WRITE_LOCK_NAMESPACE, type ConnectionContext } from '@boardsesh/shared-schema';
import type { DbInstance } from '@boardsesh/db/client';
import { FIXED_SYSTEM_OWNER_LOCK_KEY, FIXED_SYSTEM_OWNER_LOCK_NAMESPACE } from '@boardsesh/db/fixed-system-owner-order';
import { BACKGROUND_JOB_QUEUES } from '@boardsesh/db/background-jobs';
import { backgroundJobRuns, sprayWallVersions } from '@boardsesh/db/schema';
import { ART_RECIPE, canonicalArtSize } from '@boardsesh/spray-wall-geometry';

/**
 * The `spray-wall-art` family end to end: a publish queues the job in its own
 * transaction, and the job renders under exactly the maintenance worker's
 * grants, with real sharp and an in-memory bucket.
 */

type StoredObject = { body: Buffer; contentType: string; cacheControl?: string; metadata?: Record<string, string> };

const queueState = vi.hoisted(() => ({ boss: null as PgBoss | null }));
const objects = vi.hoisted(() => new Map<string, StoredObject>());
/** Runs before an upload lands; a test uses it to change the world mid-render. */
const uploadHook = vi.hoisted(() => ({ beforeUpload: null as null | ((key: string) => Promise<void>) }));
const deletedKeys = vi.hoisted(() => [] as string[]);
const storage = vi.hoisted(() => ({ configured: true }));
/** Runs when the job reads the photo; a test uses it to abort the attempt mid-render. */
const readHook = vi.hoisted(() => ({ onRead: null as null | (() => void) }));

vi.mock('../services/job-queue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/job-queue')>()),
  getJobQueue: () => queueState.boss,
}));
vi.mock('../storage/s3', () => ({
  isS3Configured: () => storage.configured,
  getS3ObjectMetadata: async (_bucket: string, key: string) => {
    const object = objects.get(key);
    return object
      ? {
          contentType: object.contentType,
          contentLength: object.body.length,
          lastModified: new Date(),
          metadata: object.metadata,
        }
      : null;
  },
  getS3ObjectMetadataStrict: async () => null,
  getFromS3Strict: async (_bucket: string, key: string) => {
    readHook.onRead?.();
    const object = objects.get(key);
    return object
      ? { stream: Readable.from([object.body]), contentType: object.contentType, contentLength: object.body.length }
      : null;
  },
  uploadToS3: async (
    _bucket: string,
    body: Buffer,
    key: string,
    contentType: string,
    options: { cacheControl?: string; metadata?: Record<string, string> },
  ) => {
    const hook = uploadHook.beforeUpload;
    if (hook) {
      uploadHook.beforeUpload = null;
      await hook(key);
    }
    objects.set(key, { body, contentType, cacheControl: options.cacheControl, metadata: options.metadata });
    return { key };
  },
  presignGetObject: async (_bucket: string, key: string) => ({
    url: `https://private.example/${key}`,
    expiresAt: new Date(Date.now() + 900_000).toISOString(),
  }),
  copyObjectBetweenBuckets: async () => null,
  deleteFromS3: async (_bucket: string, key: string) => {
    objects.delete(key);
    deletedKeys.push(key);
  },
  getPublicUrl: (_bucket: string, key: string) => `https://media.example/${key}`,
}));
vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../lib/web-revalidate', () => ({ notifyClimbRevalidated: vi.fn(async () => undefined) }));
vi.mock('../utils/rate-limiter', () => ({ checkRateLimit: vi.fn(), resetAllRateLimits: vi.fn() }));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));

const { db } = await import('../db/client');
const { sprayWallMutations, sprayWallQueries } = await import('../graphql/resolvers/board/spray-walls');
const { sprayWallPhotoKey } = await import('../handlers/spray-wall-photos');
const { ensureBackgroundJobSchema } = await import('../workers/families/__tests__/provider-sync-fixtures');
const { executeBackgroundJob, handlerForRole } = await import('../workers/jobs');
const { assertWorkerPrivileges } = await import('../services/job-queue-client');
const { resetSprayWallArtReadThrottle } = await import('../services/spray-wall-art');
const { BatchSystemUserProof } = await import('../auth/current-store/__tests__/fixtures/batch-system-user-proof');
const { startFixedSystemOwnerBatchActor } = await import('./helpers/fixed-system-owner-batch-process');
const { logger } = await import('../utils/logger');
type BackgroundJobPayload = import('../workers/jobs').BackgroundJobPayload;

const OWNER = 'art-owner';
const queue = BACKGROUND_JOB_QUEUES['maintenance-delivery'];
const role = `art_worker_${randomUUID().replaceAll('-', '')}`;
const owner = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
const restrictedUrl = new URL(process.env.DATABASE_URL!);
restrictedUrl.searchParams.set('options', `-c role=${role}`);
const restricted = postgres(restrictedUrl.toString(), { max: 2, onnotice: () => {} });
const workerDatabase = drizzle(restricted) as unknown as DbInstance;
const ownerBoss = new PgBoss({
  connectionString: process.env.DATABASE_URL!,
  max: 1,
  migrate: false,
  supervise: false,
  schedule: false,
});
const workerBoss = new PgBoss({
  connectionString: restrictedUrl.toString(),
  max: 1,
  migrate: false,
  supervise: false,
  schedule: false,
});
ownerBoss.on('error', () => {});
workerBoss.on('error', () => {});

const ctx = { connectionId: 'conn-art', isAuthenticated: true, userId: OWNER } as unknown as ConnectionContext;

/** A front-on photo: a 2400 x 1800 grey-to-red gradient with a blue square where the hold is. */
async function photoJpeg(): Promise<Buffer> {
  const width = 2400;
  const height = 1800;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 3;
      const onHold = Math.abs(x - 500) < 40 && Math.abs(y - 500) < 40;
      pixels[offset] = onHold ? 0 : Math.round((x / width) * 255);
      pixels[offset + 1] = onHold ? 0 : 128;
      pixels[offset + 2] = onHold ? 255 : 128;
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 92 })
    .toBuffer();
}

async function createWallDraft(anchors: [number, number][] | undefined) {
  const wall = (await sprayWallMutations.createSprayWall(
    {},
    { input: { name: `Art ${uuidv4().slice(0, 6)}`, angle: 40 } },
    ctx,
  )) as { uuid: string; layoutId: number };
  const photoId = uuidv4();
  objects.set(sprayWallPhotoKey(wall.uuid, photoId), {
    body: await photoJpeg(),
    contentType: 'image/jpeg',
    metadata: { width: '2400', height: '1800' },
  });
  const version = (await sprayWallMutations.createSprayWallVersion(
    {},
    { input: { wallUuid: wall.uuid, photoId, ...(anchors ? { anchors } : {}) } },
    ctx,
  )) as { id: string };
  await sprayWallMutations.upsertSprayWallHolds(
    {},
    // Canonical (400, 400) is photo (500, 500) under the pins below: the blue square.
    { input: { wallUuid: wall.uuid, versionId: version.id, holds: [{ cx: 400, cy: 400, r: 40 }] } },
    ctx,
  );
  return { wall, versionId: Number(version.id) };
}

async function publishWall(
  anchors: [number, number][] | undefined,
  beforePublish?: (wall: { uuid: string; layoutId: number }) => Promise<void>,
) {
  const draft = await createWallDraft(anchors);
  await beforePublish?.(draft.wall);
  await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: String(draft.versionId) } }, ctx);
  return draft;
}

async function artOf(versionId: number) {
  const [row] = await db
    .select({ art: sprayWallVersions.art })
    .from(sprayWallVersions)
    .where(eq(sprayWallVersions.id, versionId));
  return row.art;
}

const runs = () => db.select().from(backgroundJobRuns).where(eq(backgroundJobRuns.family, 'spray-wall-art'));

beforeAll(async () => {
  await owner.unsafe(`CREATE ROLE "${role}" NOLOGIN`);
  await ensureBackgroundJobSchema(owner, [`maintenance-delivery=${role}`]);
  await ownerBoss.start();
  await workerBoss.start();
  queueState.boss = ownerBoss;
}, 30000);

beforeEach(async () => {
  vi.stubEnv('BATCH_FAMILIES_DISABLED', '');
  objects.clear();
  deletedKeys.length = 0;
  uploadHook.beforeUpload = null;
  storage.configured = true;
  readHook.onRead = null;
  resetSprayWallArtReadThrottle();
  await ownerBoss.deleteAllJobs(queue);
  await db.delete(backgroundJobRuns).where(eq(backgroundJobRuns.family, 'spray-wall-art'));
  await db.execute(sql`
    TRUNCATE TABLE "spray_walls", "user_boards", "board_layouts", "board_product_sizes",
                   "board_product_sizes_layouts_sets", "board_holes", "board_placements"
    RESTART IDENTITY CASCADE
  `);
  await db.execute(sql`
    INSERT INTO "users" (id, email, name, created_at, updated_at)
    VALUES (${OWNER}, ${OWNER + '@test.com'}, 'Art owner', now(), now())
    ON CONFLICT (id) DO NOTHING
  `);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  queueState.boss = null;
  await workerBoss.stop({ graceful: true, close: true });
  await ownerBoss.stop({ graceful: true, close: true });
  await restricted.end();
  await db.delete(backgroundJobRuns).where(eq(backgroundJobRuns.family, 'spray-wall-art'));
  await owner.unsafe(`DROP OWNED BY "${role}"`);
  await owner.unsafe(`DROP ROLE "${role}"`);
  await owner.end();
});

describe('spray-wall-art', () => {
  it('is queued by the publish and renders both looks under exactly the maintenance grants', async () => {
    const { wall, versionId } = await publishWall([
      [100, 100],
      [2300, 100],
      [2300, 1700],
      [100, 1700],
    ]);
    expect(await artOf(versionId)).toMatchObject({ status: 'pending', recipe: ART_RECIPE });
    const [queued] = await runs();
    expect(queued).toMatchObject({ status: 'queued', singletonKey: `art:${versionId}:${ART_RECIPE}` });

    await assertWorkerPrivileges(workerBoss.getDb());
    const [job] = await workerBoss.fetch<BackgroundJobPayload>(queue, { includeMetadata: true, batchSize: 1 });
    const result = await executeBackgroundJob(
      workerDatabase,
      workerBoss,
      job,
      handlerForRole('maintenance-delivery'),
      new AbortController().signal,
    );
    const [run] = await runs();
    expect({ result, status: run.status, errorCode: run.errorCode }).toEqual({
      result: 'succeeded',
      status: 'succeeded',
      errorCode: null,
    });

    const size = canonicalArtSize({ width: 2200, height: 1600 });
    const stem = `spray-walls/${wall.uuid}/art/${versionId}-r${ART_RECIPE}`;
    expect(await artOf(versionId)).toMatchObject({
      status: 'ready',
      width: size.width,
      height: size.height,
      cropKey: `${stem}-crop.jpg`,
      cutoutKey: `${stem}-cutout.webp`,
      quality: { verdict: 'good' },
    });
    for (const key of [
      `${stem}-crop.jpg`,
      `${stem}-crop.jpg@280.jpg`,
      `${stem}-cutout.webp`,
      `${stem}-cutout.webp@280.webp`,
    ]) {
      expect(objects.get(key)?.cacheControl, key).toBe('private, no-store');
    }

    // The crop is the flattened photo: the blue square lands at canonical (400, 400).
    const crop = await sharp(objects.get(`${stem}-crop.jpg`)!.body)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([crop.info.width, crop.info.height]).toEqual([size.width, size.height]);
    const holdPixel =
      (Math.round(400 * size.scale) * crop.info.width + Math.round(400 * size.scale)) * crop.info.channels;
    expect(crop.data[holdPixel + 2]).toBeGreaterThan(200);
    expect(crop.data[holdPixel]).toBeLessThan(60);

    // The cutout is opaque on the hold and transparent far from it.
    const cutout = await sharp(objects.get(`${stem}-cutout.webp`)!.body)
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(cutout.info.channels).toBe(4);
    const alphaAt = (x: number, y: number) =>
      cutout.data[(Math.round(y * size.scale) * cutout.info.width + Math.round(x * size.scale)) * 4 + 3];
    expect(alphaAt(400, 400)).toBeGreaterThan(240);
    expect(alphaAt(1500, 1200)).toBeLessThan(5);

    const art = (await sprayWallQueries.sprayWallArt({}, { uuid: wall.uuid }, ctx)) as { status: string } | null;
    expect(art?.status).toBe('READY');

    // Nothing beyond what the job needs.
    await expect(restricted`SELECT public_photo_key FROM spray_walls LIMIT 1`).rejects.toThrow('permission denied');
    await expect(restricted`UPDATE spray_wall_versions SET photo_key = photo_key WHERE false`).rejects.toThrow(
      'permission denied',
    );
    await expect(restricted`UPDATE spray_wall_holds SET r = r WHERE false`).rejects.toThrow('permission denied');
  }, 60000);

  it('renders the look an owner picked in the wizard, before the first publish', async () => {
    // The wizard's order: holds committed, the look step stores the background
    // on the never-published wall, then the publish.
    const { wall, versionId } = await publishWall(
      [
        [100, 100],
        [2300, 100],
        [2300, 1700],
        [100, 1700],
      ],
      async (draftWall) => {
        const draftArt = (await sprayWallQueries.sprayWallArt({}, { uuid: draftWall.uuid, version: 1 }, ctx)) as {
          status: string;
          quality: { verdict: string };
        };
        expect(draftArt).toMatchObject({ status: 'NONE', quality: { verdict: 'GOOD' } });
        const stored = (await sprayWallMutations.setSprayWallRenderSettings(
          {},
          {
            input: {
              uuid: draftWall.uuid,
              renderSettings: {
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
                background: 'hold-cutouts',
              },
            },
          },
          ctx,
        )) as { renderSettings: { background?: string } | null };
        expect(stored.renderSettings?.background).toBe('hold-cutouts');
        // Nothing is queued for a draft: the publish does it.
        expect(await runs()).toHaveLength(0);
      },
    );
    expect(await artOf(versionId)).toMatchObject({ status: 'pending', recipe: ART_RECIPE });
    expect(await runs()).toHaveLength(1);

    const [job] = await workerBoss.fetch<BackgroundJobPayload>(queue, { includeMetadata: true, batchSize: 1 });
    expect(
      await executeBackgroundJob(
        workerDatabase,
        workerBoss,
        job,
        handlerForRole('maintenance-delivery'),
        new AbortController().signal,
      ),
    ).toBe('succeeded');
    const art = (await sprayWallQueries.sprayWallArt({}, { uuid: wall.uuid }, ctx)) as {
      status: string;
      cutout: { url: string; thumbUrl: string | null } | null;
    };
    expect(art.status).toBe('READY');
    expect(art.cutout?.url).toContain(`spray-walls/${wall.uuid}/art/${versionId}-r${ART_RECIPE}-cutout.webp`);
    expect(art.cutout?.thumbUrl).toContain('-cutout.webp@280.webp');
  }, 60000);

  it('refuses a wall with no corner pins at publish, and queues nothing', async () => {
    const { versionId } = await publishWall(undefined);
    expect(await artOf(versionId)).toMatchObject({ status: 'refused', error: 'no-pins' });
    expect(await runs()).toHaveLength(0);
  });

  it('records a failure the owner can retry when the photo is gone', async () => {
    const { wall, versionId } = await publishWall([
      [100, 100],
      [2300, 100],
      [2300, 1700],
      [100, 1700],
    ]);
    for (const key of objects.keys()) {
      if (key.startsWith(`spray-walls/${wall.uuid}/`)) {
        objects.delete(key);
      }
    }
    const [job] = await workerBoss.fetch<BackgroundJobPayload>(queue, { includeMetadata: true, batchSize: 1 });
    await executeBackgroundJob(
      workerDatabase,
      workerBoss,
      job,
      handlerForRole('maintenance-delivery'),
      new AbortController().signal,
    );
    expect(await artOf(versionId)).toMatchObject({ status: 'failed', error: 'SPRAY_ART_PHOTO_MISSING' });
    const [run] = await runs();
    expect(run).toMatchObject({ status: 'failed', errorCode: 'SPRAY_ART_PHOTO_MISSING' });
  }, 30000);

  it('writes nothing for a wall deleted before the job ran', async () => {
    const { wall, versionId } = await publishWall([
      [100, 100],
      [2300, 100],
      [2300, 1700],
      [100, 1700],
    ]);
    await sprayWallMutations.deleteSprayWall({}, { uuid: wall.uuid }, ctx);
    const before = objects.size;
    const [job] = await workerBoss.fetch<BackgroundJobPayload>(queue, { includeMetadata: true, batchSize: 1 });
    await executeBackgroundJob(
      workerDatabase,
      workerBoss,
      job,
      handlerForRole('maintenance-delivery'),
      new AbortController().signal,
    );
    expect(objects.size).toBe(before);
    expect(await artOf(versionId)).toMatchObject({ status: 'pending' });
    const [run] = await runs();
    expect(run).toMatchObject({ status: 'failed', errorCode: 'SPRAY_ART_VERSION_MISSING' });
  }, 30000);

  it('takes its uploads back when the wall is deleted mid-render, and never marks it ready', async () => {
    const { wall, versionId } = await publishWall(STRAIGHT);
    uploadHook.beforeUpload = async () => {
      await sprayWallMutations.deleteSprayWall({}, { uuid: wall.uuid }, ctx);
    };
    const [job] = await workerBoss.fetch<BackgroundJobPayload>(queue, { includeMetadata: true, batchSize: 1 });
    await executeBackgroundJob(
      workerDatabase,
      workerBoss,
      job,
      handlerForRole('maintenance-delivery'),
      new AbortController().signal,
    );

    expect((await artOf(versionId))?.status).not.toBe('ready');
    const artPrefix = `spray-walls/${wall.uuid}/art/`;
    expect(deletedKeys.filter((key) => key.startsWith(artPrefix))).toHaveLength(4);
    expect([...objects.keys()].filter((key) => key.startsWith(artPrefix))).toEqual([]);
    const [run] = await runs();
    expect(run).toMatchObject({ status: 'failed', errorCode: 'SPRAY_ART_VERSION_MISSING' });
  }, 60000);

  it('records a failure, not a stuck pending, on a worker with no bucket', async () => {
    const { versionId } = await publishWall(STRAIGHT);
    const [job] = await workerBoss.fetch<BackgroundJobPayload>(queue, { includeMetadata: true, batchSize: 1 });
    storage.configured = false;
    await executeBackgroundJob(
      workerDatabase,
      workerBoss,
      job,
      handlerForRole('maintenance-delivery'),
      new AbortController().signal,
    );
    storage.configured = true;
    expect(await artOf(versionId)).toMatchObject({ status: 'failed', error: 'SPRAY_ART_STORAGE_UNAVAILABLE' });
  }, 30000);

  it('re-queues old-recipe art when the published version of a wall on a generated look is read', async () => {
    const { wall, versionId } = await publishWall(STRAIGHT);
    await ownerBoss.deleteAllJobs(queue);
    await db.delete(backgroundJobRuns).where(eq(backgroundJobRuns.family, 'spray-wall-art'));
    const oldRecipe = {
      recipe: ART_RECIPE - 1,
      status: 'ready' as const,
      width: 2048,
      height: 1489,
      cropKey: 'old-crop.jpg',
      cutoutKey: 'old-cutout.webp',
      quality: { stretch: 1, verdict: 'good' as const },
      error: null,
    };
    await db.update(sprayWallVersions).set({ art: oldRecipe }).where(eq(sprayWallVersions.id, versionId));

    // On the photo: an old-recipe row is NONE and nothing is queued for it.
    const onPhoto = (await sprayWallQueries.sprayWallArt({}, { uuid: wall.uuid }, ctx)) as { status: string };
    expect(onPhoto.status).toBe('NONE');
    expect(await runs()).toHaveLength(0);

    await db.execute(sql`
      UPDATE spray_walls SET render_settings = '{"mode":"aura","boardsesh":{},"background":"wall-crop"}'::jsonb
      WHERE board_uuid = ${wall.uuid}
    `);
    const read = (await sprayWallQueries.sprayWallArt({}, { uuid: wall.uuid }, ctx)) as { status: string };
    expect(read.status).toBe('PENDING');
    expect(await runs()).toHaveLength(1);
    expect(await artOf(versionId)).toMatchObject({ status: 'pending', recipe: ART_RECIPE });

    // A second reader is deduplicated by the singleton key.
    await db.update(sprayWallVersions).set({ art: oldRecipe }).where(eq(sprayWallVersions.id, versionId));
    await sprayWallQueries.sprayWallArt({}, { uuid: wall.uuid }, ctx);
    expect(await runs()).toHaveLength(1);
  });

  /** Point the wall at a generated look, and clear every run so far. */
  async function chooseWallCrop(wallUuid: string) {
    await db.execute(sql`
      UPDATE spray_walls SET render_settings = '{"mode":"aura","boardsesh":{},"background":"wall-crop"}'::jsonb
      WHERE board_uuid = ${wallUuid}
    `);
    await ownerBoss.deleteAllJobs(queue);
    await db.delete(backgroundJobRuns).where(eq(backgroundJobRuns.family, 'spray-wall-art'));
  }

  const artRow = (status: 'failed' | 'pending', requestedAt: string) => ({
    recipe: ART_RECIPE,
    status,
    width: null,
    height: null,
    cropKey: null,
    cutoutKey: null,
    quality: { stretch: 1, verdict: 'good' as const },
    error: status === 'failed' ? 'SPRAY_ART_RENDER_FAILED' : null,
    requestedAt,
  });

  it('never re-queues on a read of a superseded version', async () => {
    const { wall, versionId: firstVersionId } = await publishWall(STRAIGHT);
    // Version 2: the same photo, one hold more, published over version 1.
    const draft = (await sprayWallMutations.createSprayWallVersion(
      {},
      { input: { wallUuid: wall.uuid, sourceVersionId: String(firstVersionId) } },
      ctx,
    )) as { id: string };
    await sprayWallMutations.upsertSprayWallHolds(
      {},
      { input: { wallUuid: wall.uuid, versionId: draft.id, holds: [{ cx: 900, cy: 900, r: 40 }] } },
      ctx,
    );
    await sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: draft.id } }, ctx);
    await chooseWallCrop(wall.uuid);

    // Version 1 is superseded and its art is from an older recipe: a published
    // version in that state would be re-queued; this one must not be.
    await db
      .update(sprayWallVersions)
      .set({ art: { ...artRow('failed', new Date(0).toISOString()), recipe: ART_RECIPE - 1 } })
      .where(eq(sprayWallVersions.id, firstVersionId));
    const read = (await sprayWallQueries.sprayWallArt({}, { uuid: wall.uuid, version: 1 }, ctx)) as {
      status: string;
      versionNumber: number;
    };
    expect(read).toMatchObject({ versionNumber: 1, status: 'NONE' });
    expect(await runs()).toHaveLength(0);
  });

  it('retries a failed run at most hourly: a fresh failure queues nothing, an hour-old one queues one run', async () => {
    const { wall, versionId } = await publishWall(STRAIGHT);
    await chooseWallCrop(wall.uuid);

    await db
      .update(sprayWallVersions)
      .set({ art: artRow('failed', new Date().toISOString()) })
      .where(eq(sprayWallVersions.id, versionId));
    expect(((await sprayWallQueries.sprayWallArt({}, { uuid: wall.uuid }, ctx)) as { status: string }).status).toBe(
      'FAILED',
    );
    expect(await runs()).toHaveLength(0);

    await db
      .update(sprayWallVersions)
      .set({ art: artRow('failed', new Date(Date.now() - 61 * 60 * 1000).toISOString()) })
      .where(eq(sprayWallVersions.id, versionId));
    expect(((await sprayWallQueries.sprayWallArt({}, { uuid: wall.uuid }, ctx)) as { status: string }).status).toBe(
      'PENDING',
    );
    expect(await runs()).toHaveLength(1);
  });

  it('ends an attempt aborted mid-render as failed, not pending', async () => {
    const { versionId } = await publishWall(STRAIGHT);
    const [job] = await workerBoss.fetch<BackgroundJobPayload>(queue, { includeMetadata: true, batchSize: 1 });
    const shutdown = new AbortController();
    // A worker shutdown while the photo downloads: the next stage check throws,
    // and every ordinary fenced write is refused. (A lease timeout is not
    // covered: the fence itself refuses that write, and the row waits for the
    // 1 h deadline to re-queue it.)
    readHook.onRead = () => shutdown.abort();
    await executeBackgroundJob(
      workerDatabase,
      workerBoss,
      job,
      handlerForRole('maintenance-delivery'),
      shutdown.signal,
    );
    expect(await artOf(versionId)).toMatchObject({ status: 'failed', error: 'SPRAY_ART_ABORTED' });
  }, 30000);

  it('deletes the images of an older recipe once the new ones are ready', async () => {
    const { wall, versionId } = await publishWall(STRAIGHT);
    const oldStem = `spray-walls/${wall.uuid}/art/${versionId}-r0`;
    await db
      .update(sprayWallVersions)
      .set({
        art: {
          recipe: ART_RECIPE - 1,
          status: 'ready',
          width: 2048,
          height: 1489,
          cropKey: `${oldStem}-crop.jpg`,
          cutoutKey: `${oldStem}-cutout.webp`,
          quality: { stretch: 1, verdict: 'good' },
          error: null,
        },
      })
      .where(eq(sprayWallVersions.id, versionId));
    const [job] = await workerBoss.fetch<BackgroundJobPayload>(queue, { includeMetadata: true, batchSize: 1 });
    await executeBackgroundJob(
      workerDatabase,
      workerBoss,
      job,
      handlerForRole('maintenance-delivery'),
      new AbortController().signal,
    );

    expect(await artOf(versionId)).toMatchObject({ status: 'ready', recipe: ART_RECIPE });
    expect(deletedKeys.filter((key) => key.startsWith(oldStem)).sort()).toEqual(
      [
        `${oldStem}-crop.jpg`,
        `${oldStem}-crop.jpg@280.jpg`,
        `${oldStem}-cutout.webp`,
        `${oldStem}-cutout.webp@280.webp`,
      ].sort(),
    );
    // The new recipe's images stay.
    const newStem = `spray-walls/${wall.uuid}/art/${versionId}-r${ART_RECIPE}`;
    expect(deletedKeys.filter((key) => key.startsWith(newStem))).toEqual([]);
    expect(objects.has(`${newStem}-crop.jpg`)).toBe(true);
  }, 60000);

  it('throttles read-path re-queues per version, and opens nothing while the family is off', async () => {
    const { wall, versionId } = await publishWall(STRAIGHT);
    await chooseWallCrop(wall.uuid);
    const staleFailure = artRow('failed', new Date(0).toISOString());
    const read = async () =>
      ((await sprayWallQueries.sprayWallArt({}, { uuid: wall.uuid }, ctx)) as { status: string }).status;

    await db.update(sprayWallVersions).set({ art: staleFailure }).where(eq(sprayWallVersions.id, versionId));
    expect(await read()).toBe('PENDING');
    expect(await runs()).toHaveLength(1);

    // Within the window: the same stale row is NOT re-queued again.
    await ownerBoss.deleteAllJobs(queue);
    await db.delete(backgroundJobRuns).where(eq(backgroundJobRuns.family, 'spray-wall-art'));
    await db.update(sprayWallVersions).set({ art: staleFailure }).where(eq(sprayWallVersions.id, versionId));
    expect(await read()).toBe('FAILED');
    expect(await runs()).toHaveLength(0);

    // Family off: nothing is queued and the row is not touched.
    resetSprayWallArtReadThrottle();
    vi.stubEnv('BATCH_FAMILIES_DISABLED', 'spray-wall-art');
    expect(await read()).toBe('FAILED');
    expect(await runs()).toHaveLength(0);
    expect(await artOf(versionId)).toEqual(staleFailure);
  });
});

const STRAIGHT: [number, number][] = [
  [100, 100],
  [2300, 100],
  [2300, 1700],
  [100, 1700],
];

type DraftWall = Awaited<ReturnType<typeof createWallDraft>>;
type PublishOperation = 'commit' | 'publish';

function barrier() {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release };
}

function observeSettlement(pending: Promise<unknown>) {
  return pending.then(
    () => ({ succeeded: true }),
    (error: unknown) => ({ succeeded: false, error }),
  );
}

async function waitUntilHeld(held: Promise<void>, settled: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      held,
      settled.then(() => {
        throw new Error('Owned transaction ended before the expected hold');
      }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Owned transaction hold was not observed')), 4_000);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function publishDraft(operation: PublishOperation, draft: DraftWall): Promise<unknown> {
  return operation === 'commit'
    ? sprayWallMutations.commitSprayWallVersion(
        {},
        { input: { wallUuid: draft.wall.uuid, versionId: String(draft.versionId), kept: [], removed: [], added: [] } },
        ctx,
      )
    : sprayWallMutations.publishSprayWallVersion({}, { input: { versionId: String(draft.versionId) } }, ctx);
}

/** Inspect error codes only, including Drizzle's cause; optional art must not hide a deadlock. */
function postgresCodes(inputs: unknown[]): Set<string> {
  const codes = new Set<string>();
  const visited = new Set<object>();
  function inspect(input: unknown, depth: number): void {
    if (typeof input !== 'object' || input === null || visited.has(input) || depth > 6) {
      return;
    }
    visited.add(input);
    if ('code' in input && typeof input.code === 'string' && /^[A-Z0-9]{5}$/.test(input.code)) {
      codes.add(input.code);
    }
    if (Array.isArray(input)) {
      for (const member of input) {
        inspect(member, depth + 1);
      }
    }
    if ('cause' in input) {
      inspect(input.cause, depth + 1);
    }
    if ('error' in input) {
      inspect(input.error, depth + 1);
    }
  }
  for (const input of inputs) {
    inspect(input, 0);
  }
  return codes;
}

describe('cooperative fixed-owner publication with real art enqueue and a separate batch process', () => {
  const proof = new BatchSystemUserProof();
  let errorLog: MockInstance<typeof logger.error>;
  let warningLog: MockInstance<typeof logger.warn>;

  beforeAll(() => proof.start(), 30_000);
  afterAll(() => proof.close(), 30_000);
  beforeEach(async () => {
    await proof.reset();
    // The outer art fixture clears walls; the batch fixture also clears identities.
    await db.execute(sql`
      INSERT INTO users (id, email, name, created_at, updated_at)
      VALUES (${OWNER}, ${OWNER + '@test.com'}, 'Art owner', now(), now())
    `);
    vi.stubEnv('CURRENT_STORE_FIXED_SYSTEM_OWNER_ORDER_MODE', 'cooperative-staging');
    errorLog = vi.spyOn(logger, 'error').mockImplementation(() => logger);
    warningLog = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
  });
  afterEach(() => {
    errorLog?.mockRestore();
    warningLog?.mockRestore();
    vi.unstubAllEnvs();
  });

  const loggedCodes = () => postgresCodes([...errorLog.mock.calls, ...warningLog.mock.calls]);

  async function batchInput() {
    const authority = await proof.prepare();
    const { job, token } = await proof.active('refresh-recommendations');
    if (!token) {
      throw new Error('Owned batch attempt did not have an active fence');
    }
    return { authority, command: proof.command(job.id, token) };
  }

  async function assertPublishedWithArt(draft: DraftWall): Promise<void> {
    const [version] = await db
      .select({ status: sprayWallVersions.status })
      .from(sprayWallVersions)
      .where(eq(sprayWallVersions.id, draft.versionId));
    expect(version.status).toBe('published');
    expect(await artOf(draft.versionId)).toMatchObject({ status: 'pending', recipe: ART_RECIPE });
    const queuedRuns = await runs();
    expect(queuedRuns).toHaveLength(1);
    const [run] = queuedRuns;
    expect(run).toMatchObject({
      queue,
      role: 'maintenance-delivery',
      status: 'queued',
      singletonKey: `art:${draft.versionId}:${ART_RECIPE}`,
      payload: { versionId: draft.versionId, recipe: ART_RECIPE },
    });
    const jobs = await ownerBoss.findJobs<BackgroundJobPayload>(queue, {
      key: `spray-wall-art:art:${draft.versionId}:${ART_RECIPE}`,
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ id: run.id, state: 'created', data: { runId: run.id } });
    expect(loggedCodes().has('40P01')).toBe(false);
  }

  for (const operation of ['commit', 'publish'] as const) {
    it(`${operation} keeps K before its wall lock, so a separately fenced batch fails busy and art still queues`, async () => {
      const input = await batchInput();
      const draft = await createWallDraft(STRAIGHT);
      const [wall] = await owner`SELECT id FROM spray_walls WHERE board_uuid = ${draft.wall.uuid}`;
      const wallHeld = barrier();
      const releaseWall = barrier();
      const blocker = observeSettlement(
        owner.begin(async (transaction) => {
          await transaction`SELECT pg_advisory_xact_lock(${SPRAY_WALL_WRITE_LOCK_NAMESPACE}, ${wall.id})`;
          wallHeld.release();
          await releaseWall.held;
        }),
      );
      let publisher: ReturnType<typeof observeSettlement> | undefined;
      let actor: ReturnType<typeof startFixedSystemOwnerBatchActor> | undefined;
      try {
        await waitUntilHeld(wallHeld.held, blocker);
        publisher = observeSettlement(publishDraft(operation, draft));
        // pg_locks is cluster-wide: both locks must be in this exact DB and on
        // the same SQL PID, with the publisher waiting on this particular wall.
        let publisherPid = 0;
        const deadline = performance.now() + 4_000;
        while (performance.now() < deadline && !publisherPid) {
          const [held] = await proof.ownerPool`
            SELECT owner_lock.pid
            FROM pg_catalog.pg_locks AS owner_lock
            JOIN pg_catalog.pg_locks AS wall_wait ON wall_wait.pid = owner_lock.pid
            JOIN pg_catalog.pg_stat_activity AS activity ON activity.pid = owner_lock.pid
            WHERE owner_lock.locktype = 'advisory' AND owner_lock.granted
              AND owner_lock.database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
              AND owner_lock.classid = ${FIXED_SYSTEM_OWNER_LOCK_NAMESPACE}::oid
              AND owner_lock.objid = ${FIXED_SYSTEM_OWNER_LOCK_KEY}::oid AND owner_lock.objsubid = 2
              AND wall_wait.locktype = 'advisory' AND NOT wall_wait.granted
              AND wall_wait.database = owner_lock.database
              AND wall_wait.classid = ${SPRAY_WALL_WRITE_LOCK_NAMESPACE}::oid
              AND wall_wait.objid = ${Number(wall.id)}::oid AND wall_wait.objsubid = 2
              AND activity.datname = current_database() AND activity.wait_event_type = 'Lock'
          `;
          publisherPid = Number(held?.pid ?? 0);
          if (!publisherPid) {
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
        }
        expect(publisherPid).toBeGreaterThan(0);
        actor = startFixedSystemOwnerBatchActor({ ...input, holdBeforeCommit: false });
        expect(await actor.result).toMatchObject({
          outcome: 'busy',
          poolClosed: true,
          childClosed: true,
          groupDrained: true,
        });
        expect((await actor.result).postgresCode).not.toBe('40P01');
        releaseWall.release();
        expect((await blocker).succeeded).toBe(true);
        expect((await publisher).succeeded).toBe(true);
        await assertPublishedWithArt(draft);
      } finally {
        releaseWall.release();
        await actor?.stop();
        await blocker;
        await publisher;
      }
    }, 30_000);

    it(`${operation} rejects while the fenced batch holds K, then an explicit retry queues art`, async () => {
      const input = await batchInput();
      const draft = await createWallDraft(STRAIGHT);
      const actor = startFixedSystemOwnerBatchActor({ ...input, holdBeforeCommit: true });
      try {
        expect(await actor.held).toBe(true);
        await expect(publishDraft(operation, draft)).rejects.toMatchObject({
          extensions: { code: 'SERVICE_UNAVAILABLE', http: { status: 503 } },
        });
        const [version] = await db
          .select({ status: sprayWallVersions.status, art: sprayWallVersions.art })
          .from(sprayWallVersions)
          .where(eq(sprayWallVersions.id, draft.versionId));
        expect(version).toEqual({ status: 'draft', art: null });
        expect(await runs()).toHaveLength(0);
        actor.release();
        expect(await actor.result).toMatchObject({
          outcome: 'ensured',
          poolClosed: true,
          childClosed: true,
          groupDrained: true,
        });
        expect((await actor.result).postgresCode).not.toBe('40P01');
        await publishDraft(operation, draft);
        await assertPublishedWithArt(draft);
      } finally {
        await actor.stop();
      }
    }, 30_000);
  }

  it('retains outer K after a real art savepoint rolls back, without losing the published wall', async () => {
    const input = await batchInput();
    const draft = await createWallDraft(STRAIGHT);
    const constraint = `fixed_owner_art_${randomUUID().replaceAll('-', '')}`;
    // Commit fixture DDL before the product transaction; never take a table
    // lock ahead of the product's K acquisition inside its transaction.
    await db.execute(sql`
      ALTER TABLE spray_wall_versions ADD CONSTRAINT ${sql.identifier(constraint)}
      CHECK (art IS NULL OR art->>'status' <> 'pending')
    `);
    const outerHeld = barrier();
    const releaseOuter = barrier();
    const realTransaction = db.transaction.bind(db);
    const controlledTransaction: DbInstance['transaction'] = async (callback, configuration) =>
      realTransaction(async (transaction) => {
        const result = await callback(transaction);
        // The callback ran all actual publish, enqueue and SAVEPOINT SQL.
        // Pause only after it returns, before the real outer COMMIT.
        outerHeld.release();
        await releaseOuter.held;
        return result;
      }, configuration);
    const transactionSpy = vi.spyOn(db, 'transaction').mockImplementation(controlledTransaction);
    const publisher = observeSettlement(publishDraft('publish', draft));
    let actor: ReturnType<typeof startFixedSystemOwnerBatchActor> | undefined;
    try {
      await waitUntilHeld(outerHeld.held, publisher);
      expect(loggedCodes().has('23514')).toBe(true);
      expect(loggedCodes().has('40P01')).toBe(false);
      actor = startFixedSystemOwnerBatchActor({ ...input, holdBeforeCommit: false });
      expect(await actor.result).toMatchObject({
        outcome: 'busy',
        poolClosed: true,
        childClosed: true,
        groupDrained: true,
      });
      expect((await actor.result).postgresCode).not.toBe('40P01');
      releaseOuter.release();
      expect((await publisher).succeeded).toBe(true);
      const [version] = await db
        .select({ status: sprayWallVersions.status, art: sprayWallVersions.art })
        .from(sprayWallVersions)
        .where(eq(sprayWallVersions.id, draft.versionId));
      expect(version).toEqual({ status: 'published', art: null });
      expect(await runs()).toHaveLength(0);
      expect(
        await ownerBoss.findJobs(queue, { key: `spray-wall-art:art:${draft.versionId}:${ART_RECIPE}` }),
      ).toHaveLength(0);
      expect(loggedCodes().has('40P01')).toBe(false);
    } finally {
      releaseOuter.release();
      await actor?.stop();
      await publisher;
      transactionSpy.mockRestore();
      await db.execute(sql`ALTER TABLE spray_wall_versions DROP CONSTRAINT ${sql.identifier(constraint)}`);
    }
  }, 30_000);
});

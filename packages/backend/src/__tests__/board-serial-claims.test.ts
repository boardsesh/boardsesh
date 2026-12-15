import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import sharp from 'sharp';
import { eq } from 'drizzle-orm';
import { boardSerialClaims, communityRoles, gymMembers, gyms, userBoards, users } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { gymUploadHandler } from '../handlers/gym-uploads';
import { boardSerialClaimQueries, boardSerialClaimMutations } from '../graphql/resolvers/social/board-serial-claims';
import { resetAllRateLimits } from '../utils/rate-limiter';

const storage = vi.hoisted(() => ({
  upload: vi.fn(),
  read: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('../storage/s3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../storage/s3')>()),
  uploadToS3: storage.upload,
  getFromS3Strict: storage.read,
  deleteFromS3: storage.remove,
}));
vi.mock('../middleware/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../middleware/auth')>()),
  validateToken: async (userId: string) => ({ userId }),
}));

const owner = 'claim-owner';
const admin = 'claim-admin';
const editor = 'claim-editor';
const creator = 'claim-creator';
const reviewer = 'claim-reviewer';
const scoped = 'claim-scoped';
const claimUrl = '/api/board-serial-claims';
const ctx = (userId: string) => ({ connectionId: randomUUID(), isAuthenticated: true, userId }) as ConnectionContext;
const list = (userId = reviewer) => boardSerialClaimQueries.adminBoardSerialClaims(null, {}, ctx(userId));
const close = (claimUuid: string, userId = reviewer) =>
  boardSerialClaimMutations.closeBoardSerialClaim(null, { claimUuid }, ctx(userId));
const server = createServer((req, res) => {
  const url = new URL(req.url!, 'http://localhost');
  const handler = gymUploadHandler(url.pathname, req.method);
  if (handler) {
    void handler(req, res, url);
  } else {
    res.writeHead(404).end();
  }
});
let endpoint: string;
let gymUuid: string;
let boardUuid: string;
let jpeg: Blob;

beforeAll(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('No test listener');
  }
  endpoint = `http://127.0.0.1:${address.port}${claimUrl}`;
  const bytes = await sharp({ create: { width: 5, height: 4, channels: 3, background: 'white' } })
    .jpeg()
    .withMetadata()
    .toBuffer();
  jpeg = new Blob([new Uint8Array(bytes), 'NOT-PIXELS'], { type: 'image/jpeg' });
  await db
    .insert(users)
    .values(
      [owner, admin, editor, creator, reviewer, scoped].map((id) => ({ id, email: id + '@example.com', name: id })),
    );
  await db.insert(communityRoles).values([
    { userId: reviewer, role: 'admin', boardType: null },
    { userId: scoped, role: 'admin', boardType: 'kilter' },
  ]);
});

beforeEach(async () => {
  resetAllRateLimits();
  vi.resetAllMocks();
  storage.remove.mockResolvedValue(undefined);
  vi.stubEnv('PRIVATE_S3_BUCKET_NAME', 'test-claim-private');
  vi.stubEnv('PRIVATE_AWS_ACCESS_KEY_ID', 'fixture');
  vi.stubEnv('PRIVATE_AWS_SECRET_ACCESS_KEY', 'fixture');
  vi.stubEnv('PRIVATE_PUBLIC_BASE_URL', '');
  await db.delete(boardSerialClaims);
  gymUuid = randomUUID();
  boardUuid = randomUUID();
  const [gym] = await db.insert(gyms).values({ uuid: gymUuid, name: 'Example gym', ownerId: owner }).returning();
  await db.insert(gymMembers).values([
    { gymId: gym.id, userId: admin, role: 'admin' },
    { gymId: gym.id, userId: editor, role: 'editor' },
  ]);
  await db.insert(userBoards).values({
    uuid: boardUuid,
    slug: boardUuid,
    name: 'Test wall',
    boardType: 'kilter',
    ownerId: creator,
    gymId: gym.id,
    layoutId: 1,
    sizeId: 10,
    setIds: '1,2',
    isPublic: true,
  });
});

afterAll(() => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  server.close();
});

function form(photo?: Blob, serialNumber = '  qa-123  ') {
  const fields = new FormData();
  fields.set('gymUuid', gymUuid);
  fields.set('boardUuid', boardUuid);
  fields.set('serialNumber', serialNumber);
  if (photo) {
    fields.append('photo', photo, 'claim.jpg');
  }
  return fields;
}

function submit(userId: string | null, body = form()) {
  return fetch(endpoint, {
    method: 'POST',
    headers: userId ? { Authorization: `Bearer ${userId}` } : {},
    body,
    signal: AbortSignal.timeout(5000),
  });
}

function photo(userId: string, uuid: string) {
  return fetch(`${endpoint}?claimUuid=${uuid}`, { headers: { Authorization: `Bearer ${userId}` } });
}

describe('private gym controller claims', () => {
  it('queues a normalized serial without touching the board, even on simultaneous submission', async () => {
    const results = await Promise.all([submit(owner), submit(owner)]);
    expect(results.map((result) => result.status).sort((left, right) => left - right)).toEqual([201, 409]);
    for (const result of results) {
      expect(await result.text()).not.toContain('QA-123');
    }
    const rows = await list();
    expect(rows).toMatchObject([
      { gymUuid, boardUuid, currentTarget: true, serialNumber: 'QA-123', hasPhoto: false, claimantName: owner },
    ]);
    expect(await close(rows[0].uuid)).toBe(true);
    expect(await close(rows[0].uuid)).toBe(false);
    expect(await list()).toEqual([]);
    expect(await db.select().from(boardSerialClaims)).toMatchObject([{ serialNumber: null, reviewedBy: reviewer }]);
    expect(await db.select().from(userBoards).where(eq(userBoards.uuid, boardUuid))).toMatchObject([
      { serialNumber: null, ownerId: creator, deletedAt: null, mergedIntoBoardUuid: null },
    ]);
    expect(storage.upload).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
    expect((await submit(owner)).status).toBe(201);
  });

  it('requires an authenticated owner or admin at the exact live gym, with board access', async () => {
    expect((await submit(null)).status).toBe(401);
    for (const actor of [editor, creator, scoped, reviewer]) {
      expect((await submit(actor, form(jpeg))).status).toBe(403);
    }
    const wrong = form();
    wrong.set('gymUuid', randomUUID());
    expect((await submit(owner, wrong)).status).toBe(403);
    await db.update(userBoards).set({ isPublic: false }).where(eq(userBoards.uuid, boardUuid));
    expect((await submit(owner)).status).toBe(403);
    await db.update(userBoards).set({ isPublic: true, deletedAt: new Date() }).where(eq(userBoards.uuid, boardUuid));
    expect((await submit(admin)).status).toBe(403);
    expect(await list()).toEqual([]);
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it('keeps evidence private and serves re-encoded JPEGs to global admins only, until closed', async () => {
    expect((await submit(admin, form(jpeg))).status).toBe(201);
    const [claim] = await list();
    const key = `board-serial-claims/${claim.uuid}.jpg`;
    expect(storage.upload).toHaveBeenCalledWith(
      'private',
      expect.any(Buffer),
      key,
      'image/jpeg',
      expect.objectContaining({ cacheControl: 'private, no-store', acl: null }),
    );
    const stored = storage.upload.mock.calls[0][1] as Buffer;
    expect(stored.includes('NOT-PIXELS')).toBe(false);
    expect((await sharp(stored).metadata()).exif).toBeUndefined();
    for (const actor of [creator, owner, admin, editor, scoped]) {
      await expect(list(actor)).rejects.toThrow();
      await expect(close(claim.uuid, actor)).rejects.toThrow();
      expect((await photo(actor, claim.uuid)).status).toBe(404);
    }
    expect(storage.read).not.toHaveBeenCalled();
    storage.read.mockResolvedValue({ stream: Readable.from(stored) });
    const image = await photo(reviewer, claim.uuid);
    expect(image.headers.get('cache-control')).toBe('private, no-store');
    expect(Buffer.from(await image.arrayBuffer())).toEqual(stored);
    expect(storage.read).toHaveBeenCalledWith('private', key);
    storage.remove.mockRejectedValueOnce(new Error('unavailable'));
    await expect(close(claim.uuid)).rejects.toThrow();
    expect(await list()).toHaveLength(1);
    expect(await close(claim.uuid.toUpperCase())).toBe(true);
    expect(storage.remove).toHaveBeenLastCalledWith('private', key);
    expect((await photo(reviewer, claim.uuid)).status).toBe(404);
  });

  it('rechecks after an upload and discards the object if the gym removes its admin', async () => {
    storage.upload.mockImplementationOnce(async () => {
      await db.delete(gymMembers).where(eq(gymMembers.userId, admin));
    });
    expect((await submit(admin, form(jpeg))).status).toBe(403);
    expect(storage.remove).toHaveBeenCalledWith('private', storage.upload.mock.calls[0][2]);
    expect(await list()).toEqual([]);
  });

  it('discards a second image rather than replacing the first, and flags a moved target', async () => {
    expect((await submit(admin, form(jpeg))).status).toBe(201);
    expect((await submit(admin, form(jpeg))).status).toBe(409);
    expect(storage.remove).toHaveBeenCalledWith('private', storage.upload.mock.calls[1][2]);
    await db.update(userBoards).set({ gymId: null }).where(eq(userBoards.uuid, boardUuid));
    expect(await list()).toMatchObject([{ currentTarget: false, hasPhoto: true }]);
    expect((await submit(owner)).status).toBe(403);
  });

  it('flags claims if staff access is withdrawn before review', async () => {
    expect((await submit(admin)).status).toBe(201);
    await db.delete(gymMembers).where(eq(gymMembers.userId, admin));
    expect(await list()).toMatchObject([{ currentTarget: false }]);
    expect((await submit(admin)).status).toBe(403);
  });

  it('rejects invalid serials, duplicate parts and unreadable images before any write', async () => {
    const duplicate = form();
    duplicate.append('serialNumber', 'OTHER');
    const extraPhoto = form(jpeg);
    extraPhoto.append('photo', jpeg, 'another.jpg');
    const spoof = form(new Blob(['bad'], { type: 'image/jpeg' }));
    const unsupported = form(new Blob(['bad'], { type: 'image/svg+xml' }));
    for (const invalid of [form(undefined, ' '), duplicate, extraPhoto, spoof, unsupported]) {
      expect((await submit(admin, invalid)).status).toBe(400);
    }
    expect((await submit(admin)).status).toBe(429);
    expect(await list()).toEqual([]);
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it('refuses public storage and never silently drops a requested attachment', async () => {
    vi.stubEnv('MEDIA_S3_BUCKET_NAME', '   test-claim-private   ');
    vi.stubEnv('MEDIA_AWS_ACCESS_KEY_ID', 'fixture');
    vi.stubEnv('MEDIA_AWS_SECRET_ACCESS_KEY', 'fixture');
    expect((await submit(owner, form(jpeg))).status).toBe(503);
    vi.stubEnv('MEDIA_S3_BUCKET_NAME', '');
    vi.stubEnv('AWS_S3_BUCKET_NAME', 'test-claim-private');
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'fixture');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'fixture');
    expect((await submit(owner, form(jpeg))).status).toBe(503);
    expect(storage.upload).not.toHaveBeenCalled();
    expect(storage.remove).not.toHaveBeenCalled();
    expect((await submit(owner)).status).toBe(201);
  });
});

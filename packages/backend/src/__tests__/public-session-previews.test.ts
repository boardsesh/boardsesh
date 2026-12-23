import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { parsePreviewPath } from '../services/og-family/preview-path';
import { readSharePreview } from '../services/og-family/preview';
import { loadSessionJoinCard } from '../services/og-family/load-cards';

vi.mock('../services/og-family/load-cards', () => ({ loadSessionJoinCard: vi.fn() }));
const ownerId = randomUUID();
const id = randomUUID();
const climbUuid = randomUUID();
const board = randomUUID();
const tick = randomUUID();
const day = '2026-09-10';
const personal = '/session/daily:' + ownerId + ':' + day;
const wall = '/session/daily:board:' + board + ':' + tick;
async function read(path: string) {
  const target = parsePreviewPath(path);
  expect(target).toBeTruthy();
  return readSharePreview(target!, path, true);
}
beforeAll(async () => {
  await db.insert(schema.users).values({ id: ownerId, name: 'Public', email: ownerId + '@example.com' });

  const [{ boardId }] = await db
    .insert(schema.userBoards)
    .values({
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 7,
      setIds: '1,20',
      angle: 40,
      name: 'Test wall',
      slug: 'test-' + board,
      uuid: board,
      ownerId,
    })
    .returning({ boardId: schema.userBoards.id });
  await db.insert(schema.boardClimbs).values({
    uuid: climbUuid,
    name: 'Test climb',
    boardType: 'kilter',
    layoutId: 1,
    isListed: true,
    isDraft: false,
    frames: 'p1145r15p1146r12',
  });
  await db.insert(schema.boardseshTicks).values({
    uuid: tick,
    userId: ownerId,
    boardId,
    climbUuid,
    boardType: 'kilter',
    status: 'send',
    angle: 40,
    climbedAt: day + 'T10:00:00.000Z',
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});
describe('session smartlinks require an explicitly public listing', () => {
  it('rejects an unlisted invite even when the session legacy flag is public', async () => {
    await db
      .insert(schema.boardSessions)
      .values({ id, boardPath: '/kilter/1/7/1,20/40', createdByUserId: ownerId, isPublic: true });
    const path = '/join/' + id;
    vi.mocked(loadSessionJoinCard).mockResolvedValueOnce({
      digest: 'join',
      art: null,
      content: {
        slot: 'none',
        hero: { runs: [{ text: 'Join the crew', color: '#fff' }], maxPt: 32, wrap: false },
        rows: [],
      },
    });
    expect((await read(path))?.preview.name).toBe('Join the crew');
    await db.insert(schema.resourcePrivacy).values({ kind: 'session', resourceId: id, ownerId, audience: 'unlisted' });
    expect(await read(path)).toBeNull();
    expect(loadSessionJoinCard).toHaveBeenCalledTimes(1);
  });
  it('renders only the fixed anonymous daily card and checks again before releasing it', async () => {
    const png = await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#181225' } })
      .png()
      .toBuffer();
    const request = vi.fn(async () => new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png' } }));
    vi.stubGlobal('fetch', request);
    const card = await read(personal);
    expect(card?.preview.image).toContain('api.boardsesh.com/v1/previews/share.jpg');
    const image = await card?.draw?.();
    expect(await sharp(image!).metadata()).toMatchObject({ width: 1200, height: 630, format: 'jpeg' });
    expect(request).toHaveBeenCalledWith(
      'https://www.boardsesh.com/api/og/session?' + new URLSearchParams({ sessionId: personal.slice(9) }),
      expect.objectContaining({ redirect: 'error' }),
    );
    // Older renderers ignore the surface and cannot confirm a neutral PNG.
    expect(await card?.draw?.(true)).toBeNull();
    request.mockResolvedValueOnce(
      new Response(new Uint8Array(png), {
        headers: { 'content-type': 'image/png', 'x-preview-surface': 'reddit' },
      }),
    );
    const reddit = await card?.draw?.(true);
    expect(await sharp(reddit!).metadata()).toMatchObject({ width: 1200, height: 630, format: 'jpeg' });
    expect(request).toHaveBeenLastCalledWith(
      'https://www.boardsesh.com/api/og/session?' +
        new URLSearchParams({ sessionId: personal.slice(9), surface: 'reddit' }),
      expect.objectContaining({ redirect: 'error', cache: 'no-store' }),
    );
    request.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(card?.draw?.()).rejects.toThrow('Photo temporarily unavailable');
    request.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await card?.draw?.()).toBeNull();
    request.mockRejectedValueOnce(new Error('timeout'));
    await expect(card?.draw?.()).rejects.toThrow('Photo temporarily unavailable');
    request.mockClear();
    expect(await read(wall)).not.toBeNull();
    expect(await read(wall.replace(tick, randomUUID()))).toBeNull();
    await db.insert(schema.resourcePrivacy).values({ kind: 'board', resourceId: board, ownerId, audience: 'unlisted' });
    expect(await read(wall)).toBeNull();
    await db.insert(schema.contentPrivacy).values({ entityType: 'tick', entityId: tick, ownerId, audience: 'only_me' });
    expect(await read(personal)).toBeNull();
    expect(await card?.draw?.()).toBeNull();
    expect(await card?.draw?.(true)).toBeNull();
    expect(request).not.toHaveBeenCalled();
    await db.delete(schema.contentPrivacy).where(eq(schema.contentPrivacy.entityId, tick));
    await db.insert(schema.userProfiles).values({ userId: ownerId, isPrivate: true });
    expect(await read(personal)).toBeNull();
  });
});

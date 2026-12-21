import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { boardClimbAliases, boardClimbs, boardClimbStats } from '@boardsesh/db/schema';
import { KilterPreviewSchema, ApiErrorResponseSchema } from '@boardsesh/public-api';
import { createPartnerAuthorityRuntime, type PartnerAuthorityRuntime } from '../auth/partner/authority';
import {
  createPartnerTestEnvironment,
  TEST_CONFIGURATION,
  type PartnerTestEnvironment,
} from '../auth/partner/__tests__/partner-fixture';
import { db } from '../db/client';
import { createPublicApiHandler, type PublicApiHandlerOptions } from '../handlers/public-api/router';
import { redisClientManager } from '../redis/client';
import { initBoardRenderer, waitForBoardRenderWarmup } from '../services/board-render';

const address = '192.0.2.' + (1 + Math.floor(Math.random() * 250));
const uuid = randomUUID();
const home = randomUUID().replaceAll('-', '');
const path = '/v1/previews/kilter';
const query = '?uuid=' + uuid + '&angle=35';
const frames = 'p1113r15p1131r15p1144r15p1165r15p1178r15p1198r12p1200r12p1234r13';
const original = {
  boardType: 'kilter',
  layoutId: 1,
  name: 'A good day',
  setterUsername: 'Test Setter',
  frames,
  compatibleSizeIds: [7],
  requiredSetIds: [1],
  isListed: true,
};
let environment: PartnerTestEnvironment;
let runtime: PartnerAuthorityRuntime;

async function get(url: string, options: PublicApiHandlerOptions = {}, method = 'GET', host = 'api.boardsesh.com') {
  const handler = createPublicApiHandler({
    mode: 'open',
    loadRuntime: async () => runtime,
    climbImagesEnabled: async () => true,
    ...options,
  });
  const writeHead = vi.fn();
  const end = vi.fn();
  const req = { url, method, headers: { host }, socket: { remoteAddress: address } } as IncomingMessage;
  const handled = await handler(req, { writeHead, end } as unknown as ServerResponse);
  const [status, headers] = writeHead.mock.calls[0] ?? [];
  const bytes = end.mock.calls[0]?.[0] as Buffer;
  const json = () => JSON.parse(bytes.toString());
  if (handled) {
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['access-control-allow-origin']).toBe('*');
    if (status >= 400) {
      expect(ApiErrorResponseSchema.parse(json()).requestId).toBe(headers['boardsesh-request-id']);
    }
  }
  return { handled, status, headers, bytes, json };
}

beforeAll(async () => {
  process.env.BOARD_IMAGES_ROOT ??= resolve(dirname(fileURLToPath(import.meta.url)), '../../../web/public');
  await redisClientManager.connect();
  await initBoardRenderer();
  await waitForBoardRenderWarmup();
  environment = await createPartnerTestEnvironment();
  runtime = await createPartnerAuthorityRuntime(environment.database, TEST_CONFIGURATION, {
    logbook: { feed: db, snapshots: db },
    close: async () => {},
  });
  await db.insert(boardClimbs).values([
    { ...original, uuid },
    {
      ...original,
      uuid: home,
      layoutId: 8,
      requiredSetIds: [26],
      compatibleSizeIds: [25],
      name: '#GFO Scheune - A tribute to Thüringen',
      frames: 'p4151r45p4182r45p4218r43',
    },
  ]);
  await db.insert(boardClimbStats).values({
    boardType: 'kilter',
    climbUuid: uuid,
    angle: 35,
    displayDifficulty: 16,
    ascensionistCount: 4,
    qualityNormalized: true,
    qualityAverage: 3,
    boardseshQualityCount: 1,
  });
}, 120_000);

afterAll(async () => {
  await environment?.close();
  await redisClientManager.disconnect();
});

describe('public Kilter preview metadata and image', () => {
  it('returns only the public fields, with stats for the shared angle', async () => {
    const response = await get(path + query);
    expect(response.status).toBe(200);
    const body = KilterPreviewSchema.parse(response.json());
    expect(body).toEqual({
      uuid,
      angle: 35,
      layoutId: 1,
      name: original.name,
      setter: original.setterUsername,
      title: expect.stringMatching(/^A good day, V.+ Kilter climb at 35°$/),
      description: expect.stringContaining(
        'on Kilter Board Original at 35°, set by Test Setter. 4 sends, rated 3 of 5.',
      ),
      url: 'https://www.boardsesh.com/kilter/original/12x14-commercial/screw_bolt/35/view/a-good-day-' + uuid,
      image: 'https://api.boardsesh.com' + path + '.jpg' + query,
    });
    const other = await get(path + query.replace('angle=35', 'angle=40'));
    expect(other.json().title).toBe('A good day, Kilter climb at 40°');
    expect(other.json().description).not.toMatch(/sends|rated/);
  });
  it('resolves a compact Homewall ID with the readable board URL', async () => {
    const response = await get(path + query.replace(uuid, home));
    expect(response.json().url).toBe(
      'https://www.boardsesh.com/kilter/homewall/10x12-full-ride/main-kicker_main_aux-kicker_aux/35/view/gfo-scheune-a-tribute-to-thringen-' +
        home,
    );
  });
  it('prefers a listed climb over a stale fold target, including on a hidden listing', async () => {
    const id = randomUUID();
    await db.insert(boardClimbs).values({ ...original, uuid: id, name: 'New version' });
    await db
      .insert(boardClimbAliases)
      .values({ boardType: 'kilter', aliasUuid: id, canonicalUuid: uuid, source: 'kilter' });
    const target = path + query.replace(uuid, id);
    expect((await get(target)).json().name).toBe('New version');
    await db.update(boardClimbs).set({ isHidden: true }).where(eq(boardClimbs.uuid, id));
    expect((await get(target)).status).toBe(404);
  });
  it('rechecks visibility on every JPEG request, including cache hits', async () => {
    const id = randomUUID();
    await db.insert(boardClimbs).values({ ...original, uuid: id });
    const alias = randomUUID();
    await db
      .insert(boardClimbAliases)
      .values({ boardType: 'kilter', aliasUuid: alias, canonicalUuid: id, source: 'kilter' });
    const metadata = path + query.replace(uuid, alias);
    const target = path + '.jpg' + query.replace(uuid, alias);
    expect((await get(metadata)).json()).toMatchObject({ uuid: alias, image: 'https://api.boardsesh.com' + target });
    const response = await get(target);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/jpeg');
    expect(await sharp(response.bytes).metadata()).toMatchObject({ width: 1200, height: 630, format: 'jpeg' });
    await db.update(boardClimbs).set({ isHidden: true }).where(eq(boardClimbs.uuid, id));
    expect((await get(target)).status).toBe(404);
    expect((await get(metadata)).status).toBe(404);
  });
  it.each([
    { isDraft: true },
    { isHidden: true },
    { isListed: false },
    { boardType: 'tension' },
    { layoutId: 2 },
    { compatibleSizeIds: [99] },
    { requiredSetIds: [99] },
  ])('omits unsuitable climbs %j', async (change) => {
    const id = randomUUID();
    await db.insert(boardClimbs).values({ ...original, ...change, uuid: id });
    for (const suffix of ['', '.jpg']) {
      expect((await get(path + suffix + query.replace(uuid, id))).status).toBe(404);
    }
  });
  it('returns no image for unsupported frames or when partner images are paused', async () => {
    const id = randomUUID();
    await db.insert(boardClimbs).values({ ...original, uuid: id, frames: 'invalid' });
    expect((await get(path + query.replace(uuid, id))).json().image).toBeNull();
    expect((await get(path + '.jpg' + query.replace(uuid, id))).status).toBe(404);
    const off = { climbImagesEnabled: async () => false };
    expect((await get(path + query, off)).json().image).toBeNull();
    expect((await get(path + '.jpg' + query, off)).status).toBe(404);
  });
  it('requires only the two validated parameters and respects the API host and mode', async () => {
    const loadRuntime = vi.fn();
    for (const bad of [
      '',
      query + '&angle=35',
      query + '&frames=foo',
      query + '&uuid=' + uuid,
      query.replace('angle=35', 'angle=37'),
      '?uuid=no&angle=35',
    ]) {
      expect((await get(path + bad, { loadRuntime })).status).toBe(400);
    }
    expect((await get(path + query, { mode: 'hold', loadRuntime })).status).toBe(503);
    expect((await get(path + query, { mode: 'off', loadRuntime })).handled).toBe(false);
    expect((await get(path + query, { loadRuntime }, 'POST')).handled).toBe(false);
    expect((await get(path + query, { loadRuntime }, 'GET', 'ws.boardsesh.com')).handled).toBe(false);
    expect(loadRuntime).not.toHaveBeenCalled();
  });
});

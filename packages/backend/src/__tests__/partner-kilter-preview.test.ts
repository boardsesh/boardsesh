import { minimumKilterSetup } from '../services/public-api/kilter-setup';
import * as links from '../services/public-share-links';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import {
  users,
  playlists,
  playlistOwnership,
  boardClimbAliases,
  boardClimbs,
  boardClimbStats,
} from '@boardsesh/db/schema';
import { parseSharePath } from '@boardsesh/play-view/short-links';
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

// Give the two suites distinct test clients. Together they exceed one minute's preview quota.
const client = 1 + Math.floor(Math.random() * 250);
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
  const req = {
    url,
    method,
    headers: { host },
    socket: { remoteAddress: url.startsWith('/v1/previews/share') ? '198.51.100.' + client : '192.0.2.' + client },
  } as IncomingMessage;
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
      sizeId: 7,
      setIds: [1],
      setup: 'Original · 12×14 · Bolt-ons',
      name: original.name,
      setter: original.setterUsername,
      title: expect.stringMatching(/^A good day, V.+ Kilter climb at 35°$/),
      description: expect.stringContaining(
        'on Kilter Board Original · 12×14 · Bolt-ons at 35°, set by Test Setter. 4 sends, rated 3 of 5.',
      ),
      url: 'https://www.boardsesh.com/kilter/original/12x14-commercial/bolt/35/view/a-good-day-' + uuid,
      image: 'https://api.boardsesh.com' + path + '.jpg' + query,
    });
    const other = await get(path + query.replace('angle=35', 'angle=40'));
    expect(other.json().title).toBe('A good day, Kilter climb at 40°');
    expect(other.json().description).not.toMatch(/sends|rated/);
  });
  it('issues a stable short link on POST, rechecks it and keeps GET read-only', async () => {
    const id = randomUUID();
    await db.insert(boardClimbs).values({ ...original, uuid: id });
    const target = path + query.replace(uuid, id);
    expect((await get(target)).json()).not.toHaveProperty('shortUrl');
    const response = await get(target, {}, 'POST');
    expect(response.status).toBe(200);
    const { shortUrl, url } = KilterPreviewSchema.parse(response.json());
    expect(shortUrl).toMatch(/^https:\/\/bse\.sh\/c\/[a-zA-Z0-9]{8}$/);
    expect((await get(target, {}, 'POST')).json().shortUrl).toBe(shortUrl);
    const code = new URL(shortUrl!).pathname;
    expect((await links.resolvePublicShare(code))?.path).toBe(new URL(url).pathname);
    const lookup = '/v1/previews/share';
    const search = '?' + new URLSearchParams({ path: '/share-links' + code });
    const share = await get(lookup + search);
    expect(share.json()).toMatchObject({
      url: shortUrl,
      image: 'https://api.boardsesh.com' + lookup + '.jpg' + search,
    });
    expect((await get(lookup + '.jpg' + search)).status).toBe(200);
    await db.update(boardClimbs).set({ isHidden: true }).where(eq(boardClimbs.uuid, id));
    expect((await get(lookup + search)).status).toBe(404);
    expect((await get(lookup + '.jpg' + search)).status).toBe(404);
    expect((await get(target, {}, 'POST')).status).toBe(404);
  });
  it('returns the permalink when short code issuance stalls', async () => {
    const issue = vi.spyOn(links, 'issuePublicShare').mockReturnValueOnce(new Promise(() => {}));
    try {
      const response = await get(path + query, {}, 'POST');
      expect(response.status).toBe(200);
      expect(response.json().url).toContain('/35/view/a-good-day-' + uuid);
      expect(response.json().shortUrl).toBeNull();
      expect(issue).toHaveBeenCalledTimes(1);
    } finally {
      issue.mockRestore();
    }
  }, 5000);
  it('preserves the full link if short code issuance fails', async () => {
    const issue = vi.spyOn(links, 'issuePublicShare').mockRejectedValueOnce(new Error('unavailable'));
    try {
      const response = await get(path + query, {}, 'POST');
      expect(response.status).toBe(200);
      expect(response.json().url).toContain('/35/view/a-good-day-' + uuid);
      expect(response.json().shortUrl).toBeFalsy();
      expect(issue).toHaveBeenCalledTimes(1);
    } finally {
      issue.mockRestore();
    }
  });
  it('keeps a hold exactly on the 8×12 boundary visible when size metadata is missing', () => {
    // Placement 1160 is at x=24, the left edge of the 8×12 Home wall.
    expect(minimumKilterSetup(1, { compatibleSizes: null, requiredSets: null, frames: 'p1160r15p1200r13' })).toEqual({
      sizeId: 27,
      setIds: [1],
    });
  });
  it('does not invent a compatible setup for an unknown placement', () => {
    expect(minimumKilterSetup(1, { compatibleSizes: null, requiredSets: null, frames: 'p999999r15' })).toBeNull();
  });
  it('resolves a compact Homewall ID with the readable board URL', async () => {
    const response = await get(path + query.replace(uuid, home));
    expect(response.json().url).toBe(
      'https://www.boardsesh.com/kilter/homewall/10x12-full-ride/main/35/view/gfo-scheune-a-tribute-to-thringen-' +
        home,
    );
  });
  it.each([
    {
      layoutId: 1,
      compatibleSizeIds: [28, 7, 10, 8, 17],
      requiredSetIds: [1],
      sizeId: 8,
      segment: 'original/8x12-home/bolt',
      frames,
    },
    {
      layoutId: 1,
      compatibleSizeIds: [28],
      requiredSetIds: [20, 1, 20],
      sizeId: 28,
      segment: 'original/16x12-super-wide/screw_bolt',
      frames: 'p4700r15p4795r15p1144r12p1200r13',
    },
    {
      layoutId: 8,
      compatibleSizeIds: [25, 24, 23, 17, 18, 19],
      requiredSetIds: [26],
      sizeId: 18,
      segment: 'homewall/7x10-mainline/main',
      frames: 'p4151r45p4182r45p4218r43',
    },
    {
      layoutId: 8,
      compatibleSizeIds: [17, 18, 19, 23, 24, 25, 26],
      requiredSetIds: [29, 26, 28],
      sizeId: 24,
      segment: 'homewall/8x12-mainline/main-kicker_main_aux-kicker',
      frames: 'p4151r45p4182r45p4218r43p4663r45p4672r45',
    },
    {
      layoutId: 8,
      compatibleSizeIds: null,
      requiredSetIds: null,
      sizeId: 26,
      segment: 'homewall/10x12-mainline/main-kicker_main_aux-kicker',
      frames: 'p4151r45p4182r45p4218r43p4490r44p4663r45p4672r45',
    },
  ])('uses $segment for metadata, JPEG and short links', async ({ sizeId, segment, ...setup }) => {
    const id = randomUUID();
    await db.insert(boardClimbs).values({ ...original, uuid: id, ...setup });
    const q = query.replace(uuid, id);
    const metadata = (await get(path + q)).json();
    expect(metadata.sizeId).toBe(sizeId);
    expect(metadata.setIds).toEqual([...new Set(setup.requiredSetIds ?? [26, 28, 29])].sort((a, b) => a - b));
    expect(metadata.url).toContain('/kilter/' + segment + '/35/view/');
    const posted = (await get(path + q, {}, 'POST')).json();
    expect(posted).toMatchObject(metadata);
    expect((await links.resolvePublicShare(new URL(posted.shortUrl).pathname))?.path).toBe(
      new URL(metadata.url).pathname,
    );
    const jpeg = await get(path + '.jpg' + q);
    expect(jpeg.status).toBe(200);
    expect(await sharp(jpeg.bytes).metadata()).toMatchObject({ width: 1200, height: 630, format: 'jpeg' });
  });
  it('prefers a listed climb over a stale fold target, including on a hidden listing', async () => {
    const id = randomUUID();
    await db.insert(boardClimbs).values({ ...original, uuid: id, name: 'New version' });
    await db
      .insert(boardClimbAliases)
      .values({ boardType: 'kilter', aliasUuid: id, canonicalUuid: uuid, source: 'kilter' });
    const target = path + query.replace(uuid, id);
    const link =
      '/v1/previews/share?' +
      new URLSearchParams({ path: '/kilter/original/12x14-commercial/screw_bolt/35/view/' + id });
    expect((await get(link)).json().name).toBe('New version');
    expect((await get(target)).json().name).toBe('New version');
    await db.update(boardClimbs).set({ isHidden: true }).where(eq(boardClimbs.uuid, id));
    expect((await get(target)).status).toBe(404);
    expect((await get(link)).status).toBe(404);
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
    { compatibleSizeIds: [] },
    { compatibleSizeIds: [17, 25] },
    { layoutId: 8, compatibleSizeIds: [18, 19], requiredSetIds: [26, 27] },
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
  it('accepts the Reddit layout only once on public JPEG routes', async () => {
    const loadRuntime = vi.fn();
    for (const url of [path + query, '/v1/previews/share?path=%2Fsetter%2Fexample']) {
      const jpg = url.replace('?', '.jpg?');
      for (const invalid of [url + '&surface=reddit', jpg + '&surface=other', jpg + '&surface=reddit&surface=reddit']) {
        expect((await get(invalid, { loadRuntime })).status).toBe(400);
      }
    }
    expect(loadRuntime).not.toHaveBeenCalled();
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
    expect((await get(path + '.jpg' + query, { loadRuntime }, 'POST')).handled).toBe(false);
    expect((await get(path + query, { loadRuntime }, 'GET', 'ws.boardsesh.com')).handled).toBe(false);
    expect(loadRuntime).not.toHaveBeenCalled();
  });
});

describe('public smartlink previews', () => {
  const endpoint = '/v1/previews/share';
  it('keeps the shared full board and its short code identical while the portal chooses the smallest setup', async () => {
    const id = randomUUID();
    await db.insert(boardClimbs).values({ ...original, uuid: id, compatibleSizeIds: [7, 8, 10, 28] });
    const full = '/kilter/original/12x14-commercial/screw_bolt/35/view/a-good-day-' + id;
    const target = parseSharePath(full);
    if (!target) {
      throw Error('Expected a public climb');
    }
    const short = await links.issuePublicShare(target);
    if (!short) {
      throw Error('Expected a public short link');
    }
    const imageFor = async (sharedPath: string, suffix = '') => {
      const response = await get(endpoint + '.jpg?' + new URLSearchParams({ path: sharedPath }) + suffix);
      expect(response.status).toBe(200);
      return response.bytes;
    };
    const shared = await imageFor(full);
    expect(shared.equals(await imageFor('/share-links' + new URL(short).pathname))).toBe(true);
    const q = query.replace(uuid, id);
    const minimum = (await get(path + q)).json();
    expect(minimum).toMatchObject({ sizeId: 8, setIds: [1], angle: 35 });
    const portal = await get(path + '.jpg' + q);
    expect(portal.status).toBe(200);
    expect(portal.bytes.equals(await imageFor(new URL(minimum.url).pathname))).toBe(true);
    expect(shared.equals(portal.bytes)).toBe(false);
    const suffix = '&surface=reddit';
    const neutral = await imageFor(full, suffix);
    expect(neutral.equals(shared)).toBe(false);
    expect(neutral.equals(await imageFor('/share-links' + new URL(short).pathname, suffix))).toBe(true);
    const reddit = await get(path + '.jpg' + q + suffix);
    expect(reddit.status).toBe(200);
    expect(reddit.bytes.equals(await imageFor(new URL(minimum.url).pathname, suffix))).toBe(true);
    expect(reddit.bytes.equals(portal.bytes)).toBe(false);
    expect(reddit.bytes.equals(neutral)).toBe(false);
  });
  it('renders a playlist and withdraws both responses after a privacy change', async () => {
    const owner = randomUUID();
    const id = randomUUID();
    await db.insert(users).values({ id: owner, email: owner + '@example.com', name: 'Tester' });
    const [list] = await db
      .insert(playlists)
      .values({ uuid: id, boardType: 'kilter', layoutId: 1, name: 'Training day', isPublic: true })
      .returning({ id: playlists.id });
    await db.insert(playlistOwnership).values({ playlistId: list.id, role: 'owner', userId: owner });
    const share = '/playlists/' + id;
    const search = '?' + new URLSearchParams({ path: share });
    const metadata = await get(endpoint + search);
    expect(metadata.status).toBe(200);
    expect(metadata.json()).toMatchObject({
      name: 'Training day',
      url: 'https://www.boardsesh.com' + share,
      image: 'https://api.boardsesh.com' + endpoint + '.jpg' + search,
    });
    const graphic = await get(endpoint + '.jpg' + search);
    expect(graphic.status).toBe(200);
    expect(await sharp(graphic.bytes).metadata()).toMatchObject({ format: 'jpeg', width: 1200, height: 630 });
    const neutral = endpoint + '.jpg' + search + '&surface=reddit';
    const reddit = await get(neutral);
    expect(reddit.status).toBe(200);
    expect(reddit.bytes.equals(graphic.bytes)).toBe(false);
    expect((await get(endpoint + search, { climbImagesEnabled: async () => false })).json().image).toBeNull();
    await db.update(playlists).set({ isPublic: false }).where(eq(playlists.id, list.id));
    expect((await get(endpoint + search)).status).toBe(404);
    expect((await get(endpoint + '.jpg' + search)).status).toBe(404);
    expect((await get(neutral)).status).toBe(404);
  });
  it.each(['/setter/Test%20Setter', '/kilter/original/12x14-commercial/screw_bolt/35/view/' + uuid])(
    'renders %s from the public catalogue',
    async (path) => {
      const search = '?' + new URLSearchParams({ path });
      const response = await get(endpoint + search);
      expect(response.status).toBe(200);
      expect(response.json().name).toBe(path.startsWith('/setter') ? 'Test Setter' : 'A good day');
      const jpeg = await get(endpoint + '.jpg' + search);
      expect(jpeg.status).toBe(200);
      expect(await sharp(jpeg.bytes).metadata()).toMatchObject({ format: 'jpeg', width: 1200, height: 630 });
    },
  );
  it.each([
    '?path=/join/abc%3Finvite%3Dsecret',
    '?path=/profile/a&path=/profile/b',
    '?path=/b/wall%3Finvite%3Dsecret',
    '?path=https://other.example/profile/a',
    '?path=/session/daily:abc:2026-02-31',
  ])('rejects %s before opening the runtime', async (query) => {
    const loadRuntime = vi.fn();
    expect((await get(endpoint + query, { loadRuntime })).status).toBe(400);
    expect(loadRuntime).not.toHaveBeenCalled();
  });
});

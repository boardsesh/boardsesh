import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request, type IncomingMessage } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  ApiErrorResponseSchema,
  ClimbImagesResponseSchema,
  type ClimbImage,
  type ClimbImagesResponse,
} from '@boardsesh/public-api';
import { PARTNER_IMAGE_TERMS_VERSION } from '@boardsesh/auth-protocol/partner-oauth';
import { getQuantumBundledGeometry } from '@boardsesh/board-constants/quantum';
import * as schema from '@boardsesh/db/schema';
import { oauthAppPolicy, oauthClient } from '@boardsesh/db/schema/auth';
import { createPartnerAuthorityRuntime, type PartnerAuthorityRuntime } from '../auth/partner/authority';
import { createPartnerDatabaseHandle } from '../auth/partner/transaction';
import { db } from '../db/client';
import { API_HOSTNAME, rejectApiHostRequest } from '../handlers/api-host';
import { CLIMB_IMAGE_RENDERS_PER_APP, CLIMB_IMAGE_REQUESTS_PER_ADDRESS } from '../handlers/public-api/images';
import { createPublicApiHandler, type PublicApiHandlerOptions } from '../handlers/public-api/router';
import { redisClientManager } from '../redis/client';
import {
  getBoardRenderRuntimeStats,
  initBoardRenderer,
  runOnPartnerRenderLane,
  waitForBoardRenderWarmup,
} from '../services/board-render';
import { getPartnerRenderStats, resetPartnerRenderCaches } from '../services/partner-render';
import {
  createPartnerTestEnvironment,
  TEST_CONFIGURATION,
  testSessionBridge,
  type PartnerTestEnvironment,
  type TestClient,
} from '../auth/partner/__tests__/partner-fixture';

/**
 * `GET /v1/logbook/images` and `GET|HEAD /v1/images/{token}.{ext}` through the
 * real handler, real Postgres, real Redis and the real renderer, against
 * docs/integrations/partner-api.md "Climb images" and the `@boardsesh/public-api`
 * schemas.
 *
 * Remove these protections to prove the tests fail:
 * - the flag check: the flag-off tests answer 401 or an image.
 * - the terms gate on either route: the terms tests get 200s.
 * - the app re-check on the image URL: the suspended-app test gets an image.
 * - the climb re-check: the became-a-draft test gets an image.
 * - the extension check or the expiry check: those tests get images.
 * - counting renders only on a miss: the cache-hit half of the limit test gets 429.
 */

const MINUTE_MS = 60_000;
const TERMS = '2026-11-17';
const IMAGES_PATH = '/v1/logbook/images';
const KILTER_FRAMES = 'p1113r15p1131r15p1144r15p1165r15p1178r15p1198r12p1200r12p1234r13';
/** Grasshopper 2020, Engage set: a start, a hand and a finish. */
const GRASSHOPPER_FRAMES = 'p11r1p14r2p16r3';
const QUANTUM_FRAMES = getQuantumBundledGeometry(9101, 9201)!
  .placements.slice(0, 3)
  .map((placement, index) => `p${placement.placementId}r${[12, 13, 14][index]}`)
  .join('');
const MINTED_AT = new Date('2026-12-07T12:00:00.000Z');

let clock = MINTED_AT;
const now = () => clock;

function limiterKey(identity: string, operation: string): string {
  return `ratelimit:${identity}:${operation}:${Math.floor(Date.now() / MINUTE_MS)}`;
}

async function seedLimiter(identity: string, operation: string, count: number): Promise<void> {
  await redisClientManager.getClients().publisher.set(limiterKey(identity, operation), String(count), 'EX', 120);
}

/** What this minute's window has counted for `identity`, so a test proves a request was (or was not) charged. */
async function countedInWindow(identity: string, operation: string): Promise<number> {
  return Number((await redisClientManager.getClients().publisher.get(limiterKey(identity, operation))) ?? 0);
}

async function waitUntil(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting until ${what}`);
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 5));
  }
}

/** Limits use fixed one-minute windows, so a counting test must not straddle a rollover. */
async function enoughWindowLeft(minimumMs = 20_000): Promise<void> {
  const remainingMs = MINUTE_MS - (Date.now() % MINUTE_MS);
  if (remainingMs < minimumMs) {
    await new Promise((resolveWait) => setTimeout(resolveWait, remainingMs + 50));
  }
}

function randomClientIp(): string {
  return `203.0.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 254) + 1}`;
}

interface SentResponse {
  status: number;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

interface SendOptions {
  token?: string;
  clientIp?: string;
}

async function startApiHost(options: PublicApiHandlerOptions) {
  const handler = createPublicApiHandler(options);
  const server = createServer((req, res) => {
    void (async () => {
      if (await handler(req, res)) {
        return;
      }
      const pathname = new URL(req.url ?? '/', 'http://backend.internal').pathname;
      if (rejectApiHostRequest(req, res, pathname)) {
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ reachedDispatcher: true }));
    })();
  });
  const openSockets = new Set<Socket>();
  server.on('connection', (socket) => {
    openSockets.add(socket);
    socket.on('close', () => openSockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;

  function send(method: string, path: string, sendOptions: SendOptions = {}): Promise<SentResponse> {
    return new Promise((resolveResponse, reject) => {
      const outgoing = request(
        {
          host: '127.0.0.1',
          port,
          method,
          path,
          agent: false,
          headers: {
            Host: API_HOSTNAME,
            'X-Forwarded-For': sendOptions.clientIp ?? randomClientIp(),
            ...(sendOptions.token ? { Authorization: `Bearer ${sendOptions.token}` } : {}),
          },
        },
        (incoming) => {
          const chunks: Buffer[] = [];
          incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
          incoming.on('end', () =>
            resolveResponse({
              status: incoming.statusCode ?? 0,
              headers: incoming.headers,
              body: Buffer.concat(chunks),
            }),
          );
        },
      );
      outgoing.on('error', reject);
      outgoing.end();
    });
  }

  return {
    send,
    async close() {
      for (const socket of openSockets) {
        socket.destroy();
      }
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    },
  };
}

type ApiHost = Awaited<ReturnType<typeof startApiHost>>;

function imagesPath(query: Record<string, string>): string {
  return `${IMAGES_PATH}?${new URLSearchParams(query).toString()}`;
}

/** A documented error, checked against the strict contract. */
function errorOf(response: SentResponse, status: number, error: string) {
  expect(response.status, response.body.toString('utf8')).toBe(status);
  expect(response.headers['cache-control']).toBe('no-store');
  const body = ApiErrorResponseSchema.parse(JSON.parse(response.body.toString('utf8')));
  expect(body.error).toBe(error);
  expect(body.requestId).toBe(response.headers['boardsesh-request-id']);
  return body;
}

/** An error from the image URL: also readable from any page. */
function imageErrorOf(response: SentResponse, status: number, error: string) {
  const body = errorOf(response, status, error);
  expect(response.headers['access-control-allow-origin']).toBe('*');
  expect(response.headers['x-content-type-options']).toBe('nosniff');
  return body;
}

function imagesOf(response: SentResponse): ClimbImagesResponse['images'] {
  expect(response.status, response.body.toString('utf8')).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['ratelimit-limit']).toBeDefined();
  const body = JSON.parse(response.body.toString('utf8')) as ClimbImagesResponse;
  expect(ClimbImagesResponseSchema.parse(body)).toEqual(body);
  return body.images;
}

function imageOf(entry: ClimbImagesResponse['images'][number] | undefined): ClimbImage {
  if (!entry || entry.url === null) {
    throw new Error(`Expected an image, got ${JSON.stringify(entry)}`);
  }
  return entry as ClimbImage;
}

/** The minted URL's path on the test host: the issuer's origin is the test API host's. */
function bytesPath(image: ClimbImage): string {
  const url = new URL(image.url);
  expect(url.origin).toBe(new URL(TEST_CONFIGURATION.issuer).origin);
  return url.pathname;
}

describe('the climb image routes', () => {
  let environment: PartnerTestEnvironment;
  let runtime: PartnerAuthorityRuntime;
  let imagesHost: ApiHost;
  let defaultTermsHost: ApiHost;
  let flagOffHost: ApiHost;
  let holdHost: ApiHost;
  let app: { client: TestClient; token: string };
  let otherClimberTick: string;
  const climbs = { kilter: randomUUID(), draft: randomUUID(), laterDraft: randomUUID(), grasshopper: randomUUID() };
  const ticks = { kilter: '', draft: '', laterDraft: '' };

  async function insertTick(
    userId: string,
    climbUuid: string,
    { boardType = 'kilter', angle = 40 }: { boardType?: string; angle?: number } = {},
  ): Promise<string> {
    const uuid = randomUUID();
    await db.insert(schema.boardseshTicks).values({
      uuid,
      userId,
      boardType,
      climbUuid,
      angle,
      status: 'send',
      climbedAt: '2026-11-01 10:00:00',
    });
    return uuid;
  }

  /** An app that accepted `termsVersion`, with a token for its owner's logbook and that owner's ticks. */
  async function createImageApp(termsVersion: string | null = TERMS, scopes = ['logbook:read']) {
    const client = await environment.createClient();
    await db
      .update(oauthAppPolicy)
      .set({ termsVersion, termsAcceptedAt: new Date() })
      .where(eq(oauthAppPolicy.clientId, client.clientId));
    const { access_token: token } = await environment.issueTokens(client, scopes);
    return { client, token };
  }

  /** Mints one image of `tickId` on the images host. */
  async function mint(
    tickId: string,
    query: Record<string, string> = {},
    token = app.token,
    host: ApiHost = imagesHost,
  ): Promise<ClimbImage> {
    return imageOf(imagesOf(await host.send('GET', imagesPath({ tickIds: tickId, ...query }), { token }))[0]);
  }

  beforeAll(async () => {
    await redisClientManager.connect();
    process.env.BOARD_IMAGES_ROOT ??= resolve(dirname(fileURLToPath(import.meta.url)), '../../../web/public');
    await initBoardRenderer();
    await waitForBoardRenderWarmup();

    environment = await createPartnerTestEnvironment();
    runtime = await createPartnerAuthorityRuntime(environment.database, TEST_CONFIGURATION, {
      plugins: [testSessionBridge(createPartnerDatabaseHandle(environment.database))],
      logbook: { feed: db, snapshots: db },
      close: async () => {},
    });
    const base: PublicApiHandlerOptions = {
      mode: 'allowlist',
      loadRuntime: async () => runtime,
      climbImagesEnabled: async () => true,
      partnerImageTermsVersion: TERMS,
      now,
    };
    imagesHost = await startApiHost(base);
    // The shipped requirement: no version yet.
    defaultTermsHost = await startApiHost({ ...base, partnerImageTermsVersion: undefined });
    flagOffHost = await startApiHost({ ...base, climbImagesEnabled: async () => false });
    holdHost = await startApiHost({ ...base, mode: 'hold' });

    const kilter = {
      boardType: 'kilter',
      layoutId: 1,
      frames: KILTER_FRAMES,
      compatibleSizeIds: [7, 8, 10],
      requiredSetIds: [1],
      isListed: true,
    };
    await db.insert(schema.boardClimbs).values([
      { uuid: climbs.kilter, ...kilter, name: 'Floats Your Boat' },
      { uuid: climbs.draft, ...kilter, name: 'Not yet', isDraft: true },
      { uuid: climbs.laterDraft, ...kilter, name: 'Withdrawn later' },
      {
        uuid: climbs.grasshopper,
        boardType: 'grasshopper',
        layoutId: 1,
        frames: GRASSHOPPER_FRAMES,
        compatibleSizeIds: [1],
        requiredSetIds: [1],
        isListed: true,
        name: 'Slab Day',
      },
    ]);
    await db
      .insert(schema.boardClimbStats)
      .values({ boardType: 'kilter', climbUuid: climbs.kilter, angle: 40, displayDifficulty: 16 });

    app = await createImageApp();
    ticks.kilter = await insertTick(app.client.owner.userId, climbs.kilter);
    ticks.draft = await insertTick(app.client.owner.userId, climbs.draft);
    ticks.laterDraft = await insertTick(app.client.owner.userId, climbs.laterDraft);
    const otherClimber = await environment.createClimber();
    otherClimberTick = await insertTick(otherClimber.userId, climbs.kilter);
  }, 120_000);

  afterAll(async () => {
    for (const host of [imagesHost, defaultTermsHost, flagOffHost, holdHost]) {
      await host?.close();
    }
    await environment?.close();
    await redisClientManager.disconnect();
  });

  describe('the partner-climb-images flag', () => {
    it('answers 404 on both routes while it is off', async () => {
      const image = await mint(ticks.kilter);

      errorOf(
        await flagOffHost.send('GET', imagesPath({ tickIds: ticks.kilter }), { token: app.token }),
        404,
        'not_found',
      );
      errorOf(await flagOffHost.send('OPTIONS', IMAGES_PATH), 404, 'not_found');
      imageErrorOf(await flagOffHost.send('GET', bytesPath(image)), 404, 'not_found');
    });
  });

  describe('GET /v1/logbook/images', () => {
    it('needs logbook:read', async () => {
      const { token } = await createImageApp(TERMS, ['profile:read']);
      const response = await imagesHost.send('GET', imagesPath({ tickIds: ticks.kilter }), { token });

      errorOf(response, 403, 'insufficient_scope');
      expect(response.headers['www-authenticate']).toContain('scope="logbook:read"');
    });

    it('uses the shipped image terms version: older terms refused, that version served', async () => {
      // `app` accepted 2026-11-17, before the "Climb images" section existed.
      const response = await defaultTermsHost.send('GET', imagesPath({ tickIds: ticks.kilter }), { token: app.token });
      errorOf(response, 403, 'terms_required');

      expect(PARTNER_IMAGE_TERMS_VERSION).not.toBeNull();
      const current = await createImageApp(PARTNER_IMAGE_TERMS_VERSION);
      expect(
        imagesOf(await defaultTermsHost.send('GET', imagesPath({ tickIds: ticks.kilter }), { token: current.token })),
      ).toHaveLength(1);
    });

    it('refuses an app whose accepted terms are older than the required version, or none', async () => {
      for (const accepted of ['2026-11-01', null, `${TERMS}-draft`]) {
        const { token } = await createImageApp(accepted);
        errorOf(await imagesHost.send('GET', imagesPath({ tickIds: ticks.kilter }), { token }), 403, 'terms_required');
      }
      const newer = await createImageApp('2026-12-01');
      expect(
        imagesOf(await imagesHost.send('GET', imagesPath({ tickIds: ticks.kilter }), { token: newer.token })),
      ).toHaveLength(1);
    });

    it('answers each tick once, in the order asked, with an image or why there is none', async () => {
      const asked = [ticks.kilter, 'no-such-tick', ticks.kilter, otherClimberTick, ticks.draft, 'not a tick!'];
      const images = imagesOf(
        await imagesHost.send('GET', imagesPath({ tickIds: asked.join(',') }), { token: app.token }),
      );

      expect(images.map((entry) => entry.tickId)).toEqual([
        ticks.kilter,
        'no-such-tick',
        otherClimberTick,
        ticks.draft,
        'not a tick!',
      ]);
      expect(images.slice(1)).toEqual([
        { tickId: 'no-such-tick', url: null, unavailable: 'not_found' },
        { tickId: otherClimberTick, url: null, unavailable: 'not_found' },
        { tickId: ticks.draft, url: null, unavailable: 'not_renderable' },
        { tickId: 'not a tick!', url: null, unavailable: 'not_found' },
      ]);
      const image = imageOf(images[0]);
      expect(image).toEqual({
        tickId: ticks.kilter,
        url: expect.stringMatching(/^https:\/\/api\.boardsesh\.test\/v1\/images\/i1\.1\.[A-Za-z0-9_-]+\.webp$/),
        width: 200,
        height: expect.any(Number),
        contentType: 'image/webp',
        theme: 'light',
        expiresAt: '2026-12-09T00:00:00Z',
      });
      // The same image for the same app on the same day is one URL.
      expect((await mint(ticks.kilter)).url).toBe(image.url);
    });

    it('draws every card dark, whatever theme was asked', async () => {
      const card = await mint(ticks.kilter, { preset: 'card', theme: 'light' });

      expect([card.width, card.height, card.theme]).toEqual([1200, 630, 'dark']);
      expect((await mint(ticks.kilter, { preset: 'card', theme: 'dark' })).url).toBe(card.url);
    });

    it('mints and draws a card at any angle a tick holds, down to the -5 degree Grasshopper slab', async () => {
      const slabTick = await insertTick(app.client.owner.userId, climbs.grasshopper, {
        boardType: 'grasshopper',
        angle: -5,
      });
      const card = await mint(slabTick, { preset: 'card', format: 'png' });

      expect([card.width, card.height]).toEqual([1200, 630]);
      const response = await imagesHost.send('GET', bytesPath(card));
      expect(response.status, response.body.toString('utf8')).toBe(200);
    });

    it('answers a tick its URL cannot carry not_renderable, and still mints the others', async () => {
      // A legacy row outside every board's angle range: the token refuses it.
      const outOfRange = await insertTick(app.client.owner.userId, climbs.kilter, { angle: 120 });
      const images = imagesOf(
        await imagesHost.send('GET', imagesPath({ tickIds: `${outOfRange},${ticks.kilter}`, preset: 'card' }), {
          token: app.token,
        }),
      );

      expect(images[0]).toEqual({ tickId: outOfRange, url: null, unavailable: 'not_renderable' });
      expect(imageOf(images[1]).tickId).toBe(ticks.kilter);
    });

    it.each([
      [{}, 'tickIds'],
      [{ tickIds: '' }, 'tickIds'],
      [{ tickIds: 'a,,b' }, 'tickIds'],
      [{ tickIds: 'a,' }, 'tickIds'],
      [{ tickIds: 'x'.repeat(65) }, 'tickIds'],
      [{ tickIds: Array.from({ length: 51 }, (_unused, index) => `tick-${index}`).join(',') }, 'tickIds'],
      [{ tickIds: 'a', preset: 'poster' }, 'preset'],
      [{ tickIds: 'a', format: 'gif' }, 'format'],
      [{ tickIds: 'a', theme: 'sepia' }, 'theme'],
    ])('refuses %o naming %s', async (query, field) => {
      const response = await imagesHost.send('GET', imagesPath(query), { token: app.token });

      expect(errorOf(response, 400, 'invalid_request').field).toBe(field);
    });

    it('takes 50 different ticks, repeats aside', async () => {
      const fifty = Array.from({ length: 50 }, (_unused, index) => `tick-${index}`);
      const images = imagesOf(
        await imagesHost.send('GET', imagesPath({ tickIds: [...fifty, 'tick-0'].join(',') }), { token: app.token }),
      );

      expect(images).toHaveLength(50);
    });
  });

  describe('GET /v1/images/{token}.{ext}', () => {
    const presets = ['thumbnail', 'board', 'card'] as const;
    const formats = [
      ['webp', 'image/webp', 'webp'],
      ['png', 'image/png', 'png'],
      ['jpeg', 'image/jpeg', 'jpeg'],
    ] as const;

    it.each(presets.flatMap((preset) => formats.map((format) => [preset, ...format] as const)))(
      'serves the %s preset as %s, at the size the mint named, cacheable until it expires',
      async (preset, format, contentType, sharpFormat) => {
        const image = await mint(ticks.kilter, { preset, format });
        const response = await imagesHost.send('GET', bytesPath(image));

        expect(response.status, response.body.toString('utf8')).toBe(200);
        expect(response.headers['content-type']).toBe(contentType);
        expect(image.contentType).toBe(contentType);
        expect(Number(response.headers['content-length'])).toBe(response.body.length);
        // Minted at noon, expiring 36 hours later: capped at a day.
        expect(response.headers['cache-control']).toBe('public, max-age=86400, s-maxage=86400');
        expect(response.headers['access-control-allow-origin']).toBe('*');
        expect(response.headers['cross-origin-resource-policy']).toBe('cross-origin');
        expect(response.headers['x-content-type-options']).toBe('nosniff');
        expect(response.headers['boardsesh-request-id']).toMatch(/^req_/);
        expect(response.headers['ratelimit-limit']).toBeUndefined();
        const metadata = await sharp(response.body).metadata();
        expect([metadata.width, metadata.height, metadata.format]).toEqual([image.width, image.height, sharpFormat]);
      },
      30_000,
    );

    it('shortens the cache lifetime to what is left before expiry', async () => {
      const image = await mint(ticks.kilter);
      clock = new Date('2026-12-08T23:00:00.000Z');
      try {
        const response = await imagesHost.send('GET', bytesPath(image));
        expect(response.headers['cache-control']).toBe('public, max-age=3600, s-maxage=3600');
      } finally {
        clock = MINTED_AT;
      }
    });

    it('answers HEAD with the same headers and no body', async () => {
      const image = await mint(ticks.kilter, { format: 'png' });
      const full = await imagesHost.send('GET', bytesPath(image));
      const head = await imagesHost.send('HEAD', bytesPath(image));

      expect(head.status).toBe(200);
      expect(head.body.length).toBe(0);
      expect(head.headers['content-length']).toBe(String(full.body.length));
      expect(head.headers['content-type']).toBe('image/png');
      expect(head.headers['cache-control']).toBe(full.headers['cache-control']);
    });

    it('answers a CORS preflight for any origin', async () => {
      const response = await imagesHost.send('OPTIONS', bytesPath(await mint(ticks.kilter)));

      expect(response.status).toBe(204);
      expect(response.headers['access-control-allow-origin']).toBe('*');
      expect(response.headers['access-control-allow-methods']).toBe('GET, HEAD');
    });

    it('answers 404 for a forged token, a wrong extension and a query string', async () => {
      const image = await mint(ticks.kilter);
      const path = bytesPath(image);
      const sealed = path.slice('/v1/images/i1.1.'.length, -'.webp'.length);
      const forged = `${sealed.slice(0, 10)}${sealed[10] === 'A' ? 'B' : 'A'}${sealed.slice(11)}`;

      imageErrorOf(await imagesHost.send('GET', `/v1/images/i1.1.${forged}.webp`), 404, 'not_found');
      imageErrorOf(await imagesHost.send('GET', '/v1/images/not-a-token.webp'), 404, 'not_found');
      imageErrorOf(await imagesHost.send('GET', path.replace(/\.webp$/, '.png')), 404, 'not_found');
      imageErrorOf(await imagesHost.send('GET', path.replace(/\.webp$/, '')), 404, 'not_found');
      imageErrorOf(await imagesHost.send('GET', `${path}?v=2`), 404, 'not_found');
      const head = await imagesHost.send('HEAD', path.replace(/\.webp$/, '.png'));
      expect([head.status, head.body.length]).toEqual([404, 0]);
    });

    it('answers 410 url_expired once the URL has expired, or its secret was retired', async () => {
      const image = await mint(ticks.kilter);
      const path = bytesPath(image);
      clock = new Date('2026-12-09T00:00:00.000Z');
      try {
        imageErrorOf(await imagesHost.send('GET', path), 410, 'url_expired');
      } finally {
        clock = MINTED_AT;
      }
      imageErrorOf(
        await imagesHost.send('GET', path.replace(/^\/v1\/images\/i1\.1\./, '/v1/images/i1.99.')),
        410,
        'url_expired',
      );
    });

    it('stops serving an app that was suspended, or whose terms no longer pass', async () => {
      const suspended = await createImageApp();
      // Each app's token reads its own owner's logbook.
      const ownTick = await insertTick(suspended.client.owner.userId, climbs.kilter);
      const ownImage = await mint(ownTick, { format: 'jpeg' }, suspended.token);
      expect((await imagesHost.send('GET', bytesPath(ownImage))).status).toBe(200);

      imageErrorOf(await defaultTermsHost.send('GET', bytesPath(ownImage)), 404, 'not_found');

      await db.update(oauthClient).set({ disabled: true }).where(eq(oauthClient.clientId, suspended.client.clientId));
      await db
        .update(oauthAppPolicy)
        .set({ suspendedAt: new Date(), suspensionReason: 'test' })
        .where(eq(oauthAppPolicy.clientId, suspended.client.clientId));
      imageErrorOf(await imagesHost.send('GET', bytesPath(ownImage)), 404, 'not_found');
    });

    it('stops serving a climb that became a draft', async () => {
      const image = await mint(ticks.laterDraft);
      expect((await imagesHost.send('GET', bytesPath(image))).status).toBe(200);

      await db.update(schema.boardClimbs).set({ isDraft: true }).where(eq(schema.boardClimbs.uuid, climbs.laterDraft));
      imageErrorOf(await imagesHost.send('GET', bytesPath(image)), 404, 'not_found');
    });

    it.each(['canonical', 'merged'] as const)(
      'withholds withdrawn Quantum supplier content from new URLs and cached %s URLs',
      async (urlKind) => {
        const originalUuid = randomUUID();
        const quantum = {
          boardType: 'quantum',
          layoutId: 9101,
          name: 'Quantum supplier climb',
          frames: QUANTUM_FRAMES,
          compatibleSizeIds: [9201],
          requiredSetIds: [1],
          isDraft: false,
          isListed: true,
          isBoardseshAuthored: false,
          userId: null,
          controllerRouteUuid: randomUUID(),
        };
        await db.insert(schema.boardClimbs).values({ uuid: originalUuid, ...quantum });
        const tickId = await insertTick(app.client.owner.userId, originalUuid, { boardType: 'quantum' });
        const image = await mint(tickId);
        resetPartnerRenderCaches();
        expect((await imagesHost.send('GET', bytesPath(image))).status).toBe(200);
        const cachedBytes = getPartnerRenderStats().cacheBytes;
        expect(cachedBytes).toBeGreaterThan(0);

        let withdrawnUuid = originalUuid;
        if (urlKind === 'merged') {
          withdrawnUuid = randomUUID();
          await db
            .insert(schema.boardClimbs)
            .values({ uuid: withdrawnUuid, ...quantum, controllerRouteUuid: randomUUID() });
          await db.insert(schema.boardClimbAliases).values({
            boardType: 'quantum',
            aliasUuid: originalUuid,
            canonicalUuid: withdrawnUuid,
            source: 'test',
          });
        }
        // Keep the supplier's holds and route id: a warm image cache must not
        // replace the live availability check, including after a catalogue merge.
        await db.update(schema.boardClimbs).set({ isListed: false }).where(eq(schema.boardClimbs.uuid, withdrawnUuid));
        const withdrawnImage = await imagesHost.send('GET', bytesPath(image));
        expect(withdrawnImage.status).toBe(404);
        imageErrorOf(withdrawnImage, 404, 'not_found');
        const head = await imagesHost.send('HEAD', bytesPath(image));
        expect(head.status).toBe(404);
        expect(head.headers['cache-control']).toBe('no-store');
        expect(head.body.length).toBe(0);
        expect(getPartnerRenderStats().cacheBytes).toBe(cachedBytes);
        expect(imagesOf(await imagesHost.send('GET', imagesPath({ tickIds: tickId }), { token: app.token }))).toEqual([
          { tickId, url: null, unavailable: 'not_renderable' },
        ]);
      },
    );

    it('answers 503 in hold mode', async () => {
      const response = await holdHost.send('GET', bytesPath(await mint(ticks.kilter)));

      imageErrorOf(response, 503, 'server_error');
      expect(response.headers['retry-after']).toBe('60');
    });

    it('limits renders per app, while images already drawn stay free', { timeout: 40_000 }, async () => {
      await enoughWindowLeft();
      const limited = await createImageApp();
      const ownTick = await insertTick(limited.client.owner.userId, climbs.kilter);
      resetPartnerRenderCaches();
      const drawn = await mint(ownTick, { preset: 'board', theme: 'dark' }, limited.token);
      expect((await imagesHost.send('GET', bytesPath(drawn))).status).toBe(200);
      expect(await countedInWindow(limited.client.clientId, 'image-render-app')).toBe(1);
      // Drawn already: served from the cache, not counted.
      expect((await imagesHost.send('GET', bytesPath(drawn))).status).toBe(200);
      expect(await countedInWindow(limited.client.clientId, 'image-render-app')).toBe(1);
      const notDrawn = await mint(ownTick, { preset: 'board', theme: 'dark', format: 'png' }, limited.token);

      await seedLimiter(limited.client.clientId, 'image-render-app', CLIMB_IMAGE_RENDERS_PER_APP);
      expect((await imagesHost.send('GET', bytesPath(drawn))).status).toBe(200);
      const refused = await imagesHost.send('GET', bytesPath(notDrawn));
      imageErrorOf(refused, 429, 'rate_limited');
      expect(refused.headers['retry-after']).toMatch(/^\d+$/);
      expect(refused.headers['ratelimit-limit']).toBe(String(CLIMB_IMAGE_RENDERS_PER_APP));
    });

    it('limits image requests per address before opening the token', { timeout: 40_000 }, async () => {
      await enoughWindowLeft();
      const clientIp = randomClientIp();
      const image = await mint(ticks.kilter, { format: 'jpeg' });
      // Every request that reaches Boardsesh counts, whatever it answers.
      expect((await imagesHost.send('GET', '/v1/images/not-a-token.webp', { clientIp })).status).toBe(404);
      expect(await countedInWindow(clientIp, 'image-request-ip')).toBe(1);
      expect((await imagesHost.send('GET', bytesPath(image), { clientIp })).status).toBe(200);
      expect((await imagesHost.send('GET', bytesPath(image), { clientIp })).status).toBe(200);
      expect(await countedInWindow(clientIp, 'image-request-ip')).toBe(3);

      await seedLimiter(clientIp, 'image-request-ip', CLIMB_IMAGE_REQUESTS_PER_ADDRESS);

      const response = await imagesHost.send('GET', '/v1/images/not-a-token.webp', { clientIp });
      imageErrorOf(response, 429, 'rate_limited');
      expect(response.headers['ratelimit-limit']).toBe(String(CLIMB_IMAGE_REQUESTS_PER_ADDRESS));
    });

    it('counts a request that joins a render under way as free', { timeout: 40_000 }, async () => {
      await enoughWindowLeft();
      const joining = await createImageApp();
      const ownTick = await insertTick(joining.client.owner.userId, climbs.kilter);
      resetPartnerRenderCaches();
      const image = await mint(ownTick, { preset: 'board', format: 'png' }, joining.token);
      // Hold the partner lane (one at a time), so the first render stays under way.
      let release = () => {};
      const gate = new Promise<void>((resolveGate) => {
        release = resolveGate;
      });
      const holder = runOnPartnerRenderLane(() => gate);
      try {
        const first = imagesHost.send('GET', bytesPath(image));
        await waitUntil(() => getPartnerRenderStats().inFlight === 1, 'the first request starts drawing');
        const second = imagesHost.send('GET', bytesPath(image));
        await waitUntil(() => getPartnerRenderStats().joined === 1, 'the second request joins it');
        release();
        const [firstAnswer, secondAnswer] = await Promise.all([first, second]);
        expect([firstAnswer.status, secondAnswer.status]).toEqual([200, 200]);
        expect(secondAnswer.body.equals(firstAnswer.body)).toBe(true);
      } finally {
        release();
        await holder;
      }
      expect(await countedInWindow(joining.client.clientId, 'image-render-app')).toBe(1);
    });

    it('answers 503 with Retry-After when the partner render lane is full', async () => {
      resetPartnerRenderCaches();
      const image = await mint(ticks.kilter, { preset: 'thumbnail', theme: 'dark', format: 'png' });
      let release = () => {};
      const gate = new Promise<void>((resolveGate) => {
        release = resolveGate;
      });
      const held = Array.from({ length: getBoardRenderRuntimeStats().partnerQueueLimit + 1 }, () =>
        runOnPartnerRenderLane(() => gate),
      );
      try {
        const response = await imagesHost.send('GET', bytesPath(image));
        imageErrorOf(response, 503, 'server_error');
        expect(response.headers['retry-after']).toBe('5');
      } finally {
        release();
        await Promise.all(held);
      }
      expect((await imagesHost.send('GET', bytesPath(image))).status).toBe(200);
    });
  });
});

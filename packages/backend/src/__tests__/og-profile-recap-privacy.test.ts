/**
 * `/og/profile-recap` against the real test Postgres and GraphQL schema. Only the
 * renderer, the rate limiter and the avatar fetch are stubbed, so a refused card
 * proves it never reached the byte cache, and the numbers are the ones the real
 * `profileSummary` select and builders produce.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { getOperationAST, type DocumentNode } from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { OgFamilyCardContent } from '@boardsesh/board-render/og-family';
import { db } from '../db/client';
import type { ProfileFactsWindow } from '../graphql/resolvers/ticks/profile-summary/tick-facts';
import { insertClimb, insertTick, insertUsers, profileSummaryFor } from './helpers/profile-summary-fixture';

const { renderFamily, documentsRun, factReads, fetchImage } = vi.hoisted(() => ({
  renderFamily: vi.fn(),
  documentsRun: [] as string[],
  factReads: [] as { userId: string; viewerUserId: string | null; window: ProfileFactsWindow | undefined }[],
  fetchImage: vi.fn(),
}));
vi.mock('../services/og-family/run-document', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/og-family/run-document')>();
  return {
    ...actual,
    runOgDocument: async (document: DocumentNode, variables: Record<string, unknown>, context: ConnectionContext) => {
      documentsRun.push(getOperationAST(document)?.name?.value ?? 'anonymous');
      return actual.runOgDocument(document, variables, context);
    },
  };
});
vi.mock('../graphql/resolvers/ticks/profile-summary/tick-facts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../graphql/resolvers/ticks/profile-summary/tick-facts')>();
  return {
    ...actual,
    selectProfileTickFacts: (userId: string, viewerUserId: string | null, window?: ProfileFactsWindow) => {
      factReads.push({ userId, viewerUserId, window });
      return actual.selectProfileTickFacts(userId, viewerUserId, window);
    },
  };
});
vi.mock('../lib/safe-image-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/safe-image-fetch')>()),
  fetchAllowedImage: fetchImage,
}));
vi.mock('../services/board-render', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/board-render')>()),
  ensureBoardRendererAvailable: vi.fn(async () => true),
  renderOgFamilyArt: renderFamily,
}));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn(async () => {}) }));

import { handleOgProfileRecap, ogFamilyRouteFor } from '../handlers/og-family';
import { profileRecapShareMutations } from '../graphql/resolvers/ticks/profile-summary/share-link';
import { resetOgFamilyLoadCaches } from '../services/og-family/load-cards';
import { createProfileRecapLink, type ProfileRecapLinkParams } from '../services/og-family/profile-recap-link';
import { recapFactsWindow } from '../services/og-family/profile-recap-model';

const CLIMBER = 'og-recap-climber';
const PRIVATE_CLIMBER = 'og-recap-private';
const DELETED_CLIMBER = 'og-recap-deleted';
const OTHER_CLIMBER = 'og-recap-other';
const LOS_ANGELES = 'America/Los_Angeles';
const NOVEMBER = '2026-11';
const NOT_FOUND_BODY = '{"error":"Not found"}';

type MockRes = {
  statusCode: number;
  body: string | Buffer | undefined;
  headers: Record<string, unknown>;
  writeHead: (status: number, headers?: Record<string, unknown>) => void;
  end: (body?: string | Buffer) => void;
  setHeader: (name: string, value: unknown) => void;
};

function makeRes(): MockRes {
  return {
    statusCode: 0,
    body: undefined,
    headers: {},
    writeHead(status, headers) {
      this.statusCode = status;
      Object.assign(this.headers, headers ?? {});
    },
    end(body) {
      this.body = body;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
  };
}

async function request(query: Record<string, string> | string): Promise<MockRes> {
  const res = makeRes();
  const search = typeof query === 'string' ? query : new URLSearchParams(query).toString();
  const req = { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } } as unknown as IncomingMessage;
  await handleOgProfileRecap(
    req,
    res as unknown as ServerResponse,
    new URL(`http://localhost/og/profile-recap?${search}`),
  );
  return res;
}

function card(userId: string, month = NOVEMBER, extra: Record<string, string> = {}): Promise<MockRes> {
  return request({ userId, month, timeZone: LOS_ANGELES, ...extra });
}

/** The query a link opens, minted at `now`. */
function signedQuery(params: Partial<ProfileRecapLinkParams> & { userId: string }, now = Date.now()) {
  const link = createProfileRecapLink({ month: NOVEMBER, timeZone: LOS_ANGELES, boardType: null, ...params }, now);
  if (!link) {
    throw new Error('expected a link');
  }
  return Object.fromEntries(new URL(link.url).searchParams);
}

function drawn(): { hero: string; rows: string[] } {
  const call = renderFamily.mock.calls.at(-1);
  if (!call) {
    throw new Error('expected a render');
  }
  const { content } = call[0] as { content: OgFamilyCardContent };
  return {
    hero: content.hero.runs.map((run) => run.text).join(''),
    rows: content.rows.map((row) => row.runs.map((run) => run.text).join('')),
  };
}

/** Every 404 carries these headers and nothing else, so none says why it was refused. */
let notFoundHeaders: Record<string, unknown> | null = null;

function expectNotFound(res: MockRes) {
  expect(res.statusCode).toBe(404);
  expect(res.body).toBe(NOT_FOUND_BODY);
  expect(res.headers).toMatchObject({
    'Content-Type': 'application/json',
    'Content-Length': NOT_FOUND_BODY.length,
    'Cache-Control': 'no-store',
  });
  notFoundHeaders ??= res.headers;
  expect(res.headers).toEqual(notFoundHeaders);
  expect(renderFamily).not.toHaveBeenCalled();
}

/** Refused before any database work: no gate, no read. */
function expectRefusedUpfront(res: MockRes) {
  expectNotFound(res);
  expect(documentsRun).toEqual([]);
  expect(factReads).toEqual([]);
}

/**
 * `count` sends of different climbs (a repeat is not another send), a day apart
 * in Los Angeles evenings from 1 November.
 */
async function insertNovemberSends(userId: string, count: number, prefix: string) {
  for (let index = 0; index < count; index += 1) {
    const day = String(2 + index).padStart(2, '0');
    await insertClimb(`${prefix}-climb-${index}`);
    await insertTick(`${prefix}-${index}`, userId, `${prefix}-climb-${index}`, {
      climbedAt: `2026-11-${day} 03:00:00`,
    });
  }
}

beforeAll(async () => {
  await insertUsers(CLIMBER, PRIVATE_CLIMBER, OTHER_CLIMBER);
  await db.insert(dbSchema.userProfiles).values({ userId: PRIVATE_CLIMBER, isPrivate: true });
});

beforeEach(async () => {
  vi.stubEnv('NEXTAUTH_SECRET', 'og-recap-test-secret');
  resetOgFamilyLoadCaches();
  documentsRun.length = 0;
  factReads.length = 0;
  fetchImage.mockReset();
  fetchImage.mockRejectedValue(new Error('no avatar in this test'));
  renderFamily.mockReset();
  renderFamily.mockResolvedValue({
    buffer: Buffer.from([0xff, 0xd8]),
    contentType: 'image/jpeg',
    cache: 'miss',
    timings: { wasmMs: 0, planeMs: 0, composeMs: 0 },
  });
  await db.delete(dbSchema.contentPrivacy);
  await db.delete(dbSchema.boardseshTicks);
  await db.delete(dbSchema.boardClimbs);
  await insertClimb('og-recap-climb');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('/og/profile-recap answers', () => {
  it('is a family route', () => {
    expect(ogFamilyRouteFor('/og/profile-recap')).toBe(handleOgProfileRecap);
    expect(ogFamilyRouteFor('/og/__proto__')).toBeUndefined();
  });

  it('serves a public profile’s month as an image, private to every cache', async () => {
    await insertNovemberSends(CLIMBER, 12, 'pub');

    const res = await card(CLIMBER);

    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Type']).toBe('image/jpeg');
    expect(res.headers['Cache-Control']).toBe('private, no-store');
    expect(res.headers['CDN-Cache-Control']).toBe('no-store');
    expect(res.headers).not.toHaveProperty('Vercel-CDN-Cache-Control');
    expect(res.headers).not.toHaveProperty('X-Robots-Tag');
    expect(drawn()).toEqual({ hero: '12 sends', rows: ['over 12 days'] });
    // One read, of the month's window, as a stranger.
    expect(factReads).toEqual([{ userId: CLIMBER, viewerUserId: null, window: recapFactsWindow(NOVEMBER) }]);
  });

  it('answers a private, an unknown and a deleted account with one identical 404', async () => {
    await insertNovemberSends(PRIVATE_CLIMBER, 12, 'priv');
    await insertUsers(DELETED_CLIMBER);
    await insertNovemberSends(DELETED_CLIMBER, 12, 'del');
    await db.delete(dbSchema.boardseshTicks).where(eq(dbSchema.boardseshTicks.userId, DELETED_CLIMBER));
    await db.delete(dbSchema.users).where(eq(dbSchema.users.id, DELETED_CLIMBER));

    for (const userId of [PRIVATE_CLIMBER, 'og-recap-nobody', DELETED_CLIMBER]) {
      expectNotFound(await card(userId));
    }
    // Each stopped at the gate: no tick was read for any of them.
    expect(documentsRun).toEqual(['OgProfileGate', 'OgProfileGate', 'OgProfileGate']);
    expect(factReads).toEqual([]);
  });

  it('opens a private profile’s card through the owner’s signed link', async () => {
    await insertNovemberSends(PRIVATE_CLIMBER, 3, 'priv-signed');

    const res = await request(signedQuery({ userId: PRIVATE_CLIMBER }));

    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toBe('private, no-store');
    expect(res.headers['CDN-Cache-Control']).toBe('no-store');
    expect(res.headers['X-Robots-Tag']).toBe('noindex, noimageindex');
    // November is over, so its thin month never says "so far".
    expect(drawn()).toEqual({ hero: '3 sends', rows: ['over 3 days'] });
    expect(factReads).toEqual([
      { userId: PRIVATE_CLIMBER, viewerUserId: PRIVATE_CLIMBER, window: recapFactsWindow(NOVEMBER) },
    ]);
  });

  it.each([
    ['another month', (query: Record<string, string>) => ({ ...query, month: '2026-10' })],
    ['another zone', (query: Record<string, string>) => ({ ...query, timeZone: 'Australia/Sydney' })],
    ['an added board', (query: Record<string, string>) => ({ ...query, boardType: 'kilter' })],
    ['a later expiry', (query: Record<string, string>) => ({ ...query, exp: String(Number(query.exp) + 1) })],
    ['another climber', (query: Record<string, string>) => ({ ...query, userId: OTHER_CLIMBER })],
    ['no signature', ({ sig: _sig, ...query }: Record<string, string>) => query],
    ['no expiry', ({ exp: _exp, ...query }: Record<string, string>) => query],
  ])('answers the same 404 for a link altered to %s', async (_label, alter) => {
    await insertNovemberSends(PRIVATE_CLIMBER, 3, 'tamper');
    expectRefusedUpfront(await request(alter(signedQuery({ userId: PRIVATE_CLIMBER }))));
  });

  it('answers the same 404 for another climber’s signature on a private profile', async () => {
    await insertNovemberSends(PRIVATE_CLIMBER, 3, 'wrong-user');
    const theirs = signedQuery({ userId: OTHER_CLIMBER });

    expectRefusedUpfront(await request({ ...theirs, userId: PRIVATE_CLIMBER }));
  });

  it('opens the link the mutation mints, whatever spelling of the zone the app sent', async () => {
    await insertNovemberSends(PRIVATE_CLIMBER, 3, 'minted');
    const owner = { connectionId: 'og-recap-minted', isAuthenticated: true, userId: PRIVATE_CLIMBER };
    const { url } = await profileRecapShareMutations.createProfileRecapShareLink(
      undefined,
      { input: { month: NOVEMBER, timeZone: 'america/los_angeles', boardType: 'kilter' } },
      owner as ConnectionContext,
    );

    const res = await request(new URL(url).search.slice(1));
    expect(res.statusCode).toBe(200);
    expect(drawn().hero).toBe('3 sends');
  });

  it('reads the first of a repeated value, so a repeat cannot point a signature elsewhere', async () => {
    await insertNovemberSends(PRIVATE_CLIMBER, 3, 'repeat');
    const query = new URLSearchParams(signedQuery({ userId: PRIVATE_CLIMBER })).toString();

    // A repeat after the signed value changes nothing: the signed card opens.
    expect((await request(`${query}&userId=${OTHER_CLIMBER}&month=2026-10`)).statusCode).toBe(200);
    renderFamily.mockClear();
    documentsRun.length = 0;
    factReads.length = 0;
    // One before it is what the route reads, and the signature does not cover it.
    expectRefusedUpfront(await request(`userId=${OTHER_CLIMBER}&${query}`));
  });

  it('answers the same 404 once a link has expired, and when no secret is configured', async () => {
    await insertNovemberSends(PRIVATE_CLIMBER, 3, 'expired');
    const yesterday = signedQuery({ userId: PRIVATE_CLIMBER }, Date.now() - 25 * 60 * 60 * 1000);
    const current = signedQuery({ userId: PRIVATE_CLIMBER });

    expectRefusedUpfront(await request(yesterday));
    vi.stubEnv('NEXTAUTH_SECRET', '');
    expectRefusedUpfront(await request(current));
  });

  it.each([
    ['a missing user id', { month: NOVEMBER }],
    ['a user id with a slash', { userId: 'a/b', month: NOVEMBER }],
    ['a missing month', { userId: CLIMBER }],
    ['month 13', { userId: CLIMBER, month: '2026-13' }],
    ['a month that is not one', { userId: CLIMBER, month: 'november' }],
    ['a future month', { userId: CLIMBER, month: '2099-01' }],
    ['a month before any logbook', { userId: CLIMBER, month: '1999-12' }],
    ['a zone longer than 64 characters', { userId: CLIMBER, month: NOVEMBER, timeZone: 'Z'.repeat(65) }],
    ['an unknown board', { userId: CLIMBER, month: NOVEMBER, boardType: 'not-a-board' }],
  ])('answers 404, never 400 or 500, for %s', async (_label, query) => {
    await insertNovemberSends(CLIMBER, 12, 'bad');
    expectRefusedUpfront(await request(query));
  });

  it('reads an unknown zone as UTC, as profileSummary does', async () => {
    await insertNovemberSends(CLIMBER, 12, 'utc');

    expect((await card(CLIMBER, NOVEMBER, { timeZone: 'Mars/Olympus_Mons' })).statusCode).toBe(200);
  });

  it('answers 404 for a month with no visible send, after the gate', async () => {
    await insertTick('attempt-only', CLIMBER, 'og-recap-climb', {
      status: 'attempt',
      climbedAt: '2026-11-10 03:00:00',
    });

    expectNotFound(await card(CLIMBER));
    expect(documentsRun).toEqual(['OgProfileGate']);
  });
});

describe('/og/profile-recap numbers', () => {
  it('counts what a stranger’s profileSummary counts, and the owner’s link what the owner sees', async () => {
    await insertNovemberSends(CLIMBER, 12, 'vis');
    await db.insert(dbSchema.contentPrivacy).values(
      ['vis-0', 'vis-1'].map((entityId) => ({
        entityType: 'tick' as const,
        entityId,
        ownerId: CLIMBER,
        audience: 'only_me' as const,
      })),
    );
    const input = { period: 'month' as const, month: NOVEMBER, timeZone: LOS_ANGELES };
    const stranger = await profileSummaryFor(CLIMBER, input, null);
    const owner = await profileSummaryFor(CLIMBER, input, CLIMBER);
    expect([stranger.totals.sends, owner.totals.sends]).toEqual([10, 12]);

    await card(CLIMBER);
    expect(drawn().hero).toBe(`${stranger.totals.sends} sends`);

    await request(signedQuery({ userId: CLIMBER }));
    expect(drawn().hero).toBe(`${owner.totals.sends} sends`);
  });

  it('keeps a send at 23:30 on the month’s last day in that month', async () => {
    // 31 January 23:30 in Los Angeles is 1 February 07:30 UTC.
    await insertTick('late-january', CLIMBER, 'og-recap-climb', { climbedAt: '2026-02-01 07:30:00' });

    await card(CLIMBER, '2026-01');
    expect(drawn()).toEqual({ hero: '1 send', rows: ['on 1 day'] });
    renderFamily.mockClear();
    expectNotFound(await card(CLIMBER, '2026-02'));
  });
});

describe('/og/profile-recap cost', () => {
  it('runs the gate every time but reads a held month once, whatever the zone’s spelling', async () => {
    await insertNovemberSends(CLIMBER, 12, 'cache');

    await card(CLIMBER);
    await card(CLIMBER, NOVEMBER, { timeZone: 'america/los_angeles' });
    await card(CLIMBER);

    expect(documentsRun).toEqual(['OgProfileGate', 'OgProfileGate', 'OgProfileGate']);
    expect(factReads).toHaveLength(1);
  });

  it('never answers a stranger from the owner’s read', async () => {
    await insertNovemberSends(CLIMBER, 12, 'levels');

    await request(signedQuery({ userId: CLIMBER }));
    await card(CLIMBER);

    expect(factReads.map((read) => read.viewerUserId)).toEqual([CLIMBER, null]);
  });

  it('keys the bytes on the access level too: an owner’s render never answers a stranger', async () => {
    await insertNovemberSends(CLIMBER, 4, 'bytes');
    const lastRender = () => renderFamily.mock.calls.at(-1)?.[0] as { cacheKey: string; content: unknown };

    // Same ticks visible to both draw the same picture, and still never share an
    // entry: a stranger's cache hit would say the owner hides nothing this month.
    await request(signedQuery({ userId: CLIMBER }));
    const ownerSame = lastRender();
    await card(CLIMBER);
    const strangerSame = lastRender();
    expect(strangerSame.content).toEqual(ownerSame.content);
    expect(strangerSame.cacheKey).not.toBe(ownerSame.cacheKey);

    // One tick only the owner sees: the numbers differ, and so must the bytes' key.
    await db
      .insert(dbSchema.contentPrivacy)
      .values({ entityType: 'tick', entityId: 'bytes-0', ownerId: CLIMBER, audience: 'only_me' });
    resetOgFamilyLoadCaches();
    await request(signedQuery({ userId: CLIMBER }));
    const owner = lastRender();
    await card(CLIMBER);
    const stranger = lastRender();

    expect(drawn().hero).toBe('3 sends');
    expect(stranger.cacheKey).not.toBe(owner.cacheKey);
    expect(stranger.cacheKey).not.toBe(strangerSame.cacheKey);
  });

  it('stops serving a profile the moment it turns private, whatever is held', async () => {
    await insertNovemberSends(CLIMBER, 12, 'turn');
    expect((await card(CLIMBER)).statusCode).toBe(200);
    renderFamily.mockClear();

    await db.insert(dbSchema.userProfiles).values({ userId: CLIMBER, isPrivate: true });
    try {
      expectNotFound(await card(CLIMBER));
    } finally {
      await db.delete(dbSchema.userProfiles).where(eq(dbSchema.userProfiles.userId, CLIMBER));
    }
  });
});

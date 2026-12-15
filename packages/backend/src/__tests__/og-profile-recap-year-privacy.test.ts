/**
 * `/og/profile-recap?year=` against the real test Postgres and GraphQL schema.
 * Only the renderer, the rate limiter and the avatar fetch are stubbed, as in
 * the month's route test, so a refused card proves it never reached the byte
 * cache and the numbers are the ones the real `profileSummary` produces.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { getOperationAST, type DocumentNode } from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { OgFamilyCardContent } from '@boardsesh/board-render/og-family';
import { db } from '../db/client';
import type { ProfileFactsWindow } from '../graphql/resolvers/ticks/profile-summary/tick-facts';
import { insertClimb, insertTick, insertUsers } from './helpers/profile-summary-fixture';
import { expectRecapNotFound, requestProfileRecapCard, type MockRes } from './helpers/og-profile-recap-route';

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

import { profileRecapShareMutations } from '../graphql/resolvers/ticks/profile-summary/share-link';
import { resetOgFamilyLoadCaches } from '../services/og-family/load-cards';
import { createProfileRecapLink, type ProfileRecapSpan } from '../services/og-family/profile-recap-link';
import { recapYearFactsWindow } from '../services/og-family/profile-year-recap-model';

const CLIMBER = 'og-year-climber';
const PRIVATE_CLIMBER = 'og-year-private';
const LOS_ANGELES = 'America/Los_Angeles';
/** A finished year whatever the clock says, so no card here reads "so far". */
const YEAR = '2025';

const request = requestProfileRecapCard;

function yearCard(userId: string, extra: Record<string, string> = {}): Promise<MockRes> {
  return request({ userId, year: YEAR, timeZone: LOS_ANGELES, ...extra });
}

/** The query an owner's link opens: the year unless a month is named. */
function signedQuery(userId: string, span: ProfileRecapSpan = { year: Number(YEAR) }) {
  const link = createProfileRecapLink({ userId, ...span, timeZone: LOS_ANGELES, boardType: null });
  if (!link) {
    throw new Error('expected a link');
  }
  return Object.fromEntries(new URL(link.url).searchParams);
}

function lastRender(): { cacheKey: string; content: OgFamilyCardContent } {
  const call = renderFamily.mock.calls.at(-1);
  if (!call) {
    throw new Error('expected a render');
  }
  return call[0] as { cacheKey: string; content: OgFamilyCardContent };
}

function drawn(): { eyebrow: string | undefined; hero: string; rows: string[] } {
  const { content } = lastRender();
  return {
    eyebrow: content.eyebrow?.runs.map((run) => run.text).join(''),
    hero: content.hero.runs.map((run) => run.text).join(''),
    rows: content.rows.map((row) => row.runs.map((run) => run.text).join('')),
  };
}

function expectNotFound(res: MockRes) {
  expectRecapNotFound(res);
  expect(renderFamily).not.toHaveBeenCalled();
}

/** Refused before any database work: no gate, no read. */
function expectRefusedUpfront(res: MockRes) {
  expectNotFound(res);
  expect(documentsRun).toEqual([]);
  expect(factReads).toEqual([]);
}

/** `count` sends of different climbs over the year's Los Angeles evenings, one a month in turn. */
async function insertYearSends(userId: string, count: number, prefix: string) {
  for (let index = 0; index < count; index += 1) {
    const month = String((index % 12) + 1).padStart(2, '0');
    const day = String(10 + Math.floor(index / 12)).padStart(2, '0');
    await insertClimb(`${prefix}-climb-${index}`);
    await insertTick(`${prefix}-${index}`, userId, `${prefix}-climb-${index}`, {
      climbedAt: `${YEAR}-${month}-${day} 03:00:00`,
    });
  }
}

beforeAll(async () => {
  await insertUsers(CLIMBER, PRIVATE_CLIMBER);
  await db.insert(dbSchema.userProfiles).values({ userId: PRIVATE_CLIMBER, isPrivate: true });
});

beforeEach(async () => {
  vi.stubEnv('NEXTAUTH_SECRET', 'og-year-test-secret');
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
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('/og/profile-recap?year= answers', () => {
  it('serves a public profile’s year as an image, reading the year’s window once', async () => {
    await insertYearSends(CLIMBER, 14, 'pub');

    const res = await yearCard(CLIMBER);

    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toBe('private, no-store');
    expect(res.headers['CDN-Cache-Control']).toBe('no-store');
    expect(drawn()).toEqual({
      eyebrow: '2025',
      hero: '14 sends',
      rows: ['over 14 days', 'All on Kilter Original'],
    });
    expect(factReads).toEqual([{ userId: CLIMBER, viewerUserId: null, window: recapYearFactsWindow(2025) }]);
  });

  it('answers 404 for a year under ten sends, after the gate', async () => {
    await insertYearSends(CLIMBER, 9, 'thin');

    expectNotFound(await yearCard(CLIMBER));
    expect(documentsRun).toEqual(['OgProfileGate']);
  });

  it('answers a private profile’s unsigned year with the 404, and opens the owner’s signed link', async () => {
    await insertYearSends(PRIVATE_CLIMBER, 12, 'priv');

    expectNotFound(await yearCard(PRIVATE_CLIMBER));
    expect(factReads).toEqual([]);

    const res = await request(signedQuery(PRIVATE_CLIMBER));
    expect(res.statusCode).toBe(200);
    expect(res.headers['X-Robots-Tag']).toBe('noindex, noimageindex');
    expect(drawn().hero).toBe('12 sends');
    expect(factReads).toEqual([
      { userId: PRIVATE_CLIMBER, viewerUserId: PRIVATE_CLIMBER, window: recapYearFactsWindow(2025) },
    ]);
  });

  it('never opens a private year with the owner’s month link, or a month with their year link', async () => {
    await insertYearSends(PRIVATE_CLIMBER, 12, 'replay');
    const { month: _month, ...monthLink } = signedQuery(PRIVATE_CLIMBER, { month: '2025-12' });
    const { year: _year, ...yearLink } = signedQuery(PRIVATE_CLIMBER);

    expectRefusedUpfront(await request({ ...monthLink, year: YEAR }));
    expectRefusedUpfront(await request({ ...yearLink, month: '2025-12' }));
  });

  it.each([
    ['both a month and a year', { userId: CLIMBER, year: YEAR, month: '2025-11' }],
    ['a future year', { userId: CLIMBER, year: '2099' }],
    ['a year before any logbook', { userId: CLIMBER, year: '1999' }],
    ['a year in another spelling', { userId: CLIMBER, year: '02025' }],
    ['a year that is not one', { userId: CLIMBER, year: 'last' }],
  ])('answers 404 before any read for %s', async (_label, query) => {
    await insertYearSends(CLIMBER, 12, 'bad');
    expectRefusedUpfront(await request(query));
  });

  it('opens the year link the mutation mints', async () => {
    await insertYearSends(PRIVATE_CLIMBER, 12, 'minted');
    const owner = { connectionId: 'og-year-minted', isAuthenticated: true, userId: PRIVATE_CLIMBER };
    const { url } = await profileRecapShareMutations.createProfileRecapShareLink(
      undefined,
      { input: { year: 2025, timeZone: 'america/los_angeles' } },
      owner as ConnectionContext,
    );

    const res = await request(new URL(url).search.slice(1));
    expect(res.statusCode).toBe(200);
    expect(drawn().hero).toBe('12 sends');
  });
});

describe('/og/profile-recap?year= cost', () => {
  it('keys the bytes on the access level and the span: no render answers another', async () => {
    await insertYearSends(CLIMBER, 12, 'keys');

    await request(signedQuery(CLIMBER));
    const owner = lastRender();
    await yearCard(CLIMBER);
    const stranger = lastRender();
    await request({ userId: CLIMBER, month: '2025-01', timeZone: LOS_ANGELES });
    const month = lastRender();

    expect(stranger.content).toEqual(owner.content);
    expect(new Set([owner.cacheKey, stranger.cacheKey, month.cacheKey]).size).toBe(3);
    // Each its own read: the owner's, the stranger's year and the stranger's month.
    expect(factReads.map((read) => [read.viewerUserId, read.window])).toEqual([
      [CLIMBER, recapYearFactsWindow(2025)],
      [null, recapYearFactsWindow(2025)],
      [null, { from: '2024-12-30 00:00:00', to: '2025-02-03 00:00:00' }],
    ]);
  });

  it('reads a held year once, whatever the zone’s spelling', async () => {
    await insertYearSends(CLIMBER, 12, 'held');

    await yearCard(CLIMBER);
    await yearCard(CLIMBER, { timeZone: 'america/los_angeles' });

    expect(documentsRun).toEqual(['OgProfileGate', 'OgProfileGate']);
    expect(factReads).toHaveLength(1);
  });
});

/**
 * `/og/profile-recap/summary`, the words www's recap share page prints beside
 * the card, against the real test Postgres and GraphQL schema. Only the
 * renderer, the rate limiter and the avatar fetch are stubbed. The point of the
 * route is that it answers exactly when the image does, so most assertions here
 * run the summary and the card side by side.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { getOperationAST, type DocumentNode } from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import type { ProfileFactsWindow } from '../graphql/resolvers/ticks/profile-summary/tick-facts';
import { insertClimb, insertTick, insertUsers } from './helpers/profile-summary-fixture';

const { renderFamily, documentsRun, factReads } = vi.hoisted(() => ({
  renderFamily: vi.fn(),
  documentsRun: [] as string[],
  factReads: [] as { userId: string; viewerUserId: string | null }[],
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
      factReads.push({ userId, viewerUserId });
      return actual.selectProfileTickFacts(userId, viewerUserId, window);
    },
  };
});
vi.mock('../lib/safe-image-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/safe-image-fetch')>()),
  fetchAllowedImage: vi.fn(async () => {
    throw new Error('no avatar in this test');
  }),
}));
vi.mock('../services/board-render', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/board-render')>()),
  ensureBoardRendererAvailable: vi.fn(async () => true),
  renderOgFamilyArt: renderFamily,
}));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn(async () => {}) }));

import { handleOgProfileRecap, handleOgProfileRecapSummary, ogFamilyRouteFor } from '../handlers/og-family';
import { resetOgFamilyLoadCaches } from '../services/og-family/load-cards';
import { createProfileRecapLink, type ProfileRecapSpan } from '../services/og-family/profile-recap-link';

const CLIMBER = 'og-recap-sum-climber';
const PRIVATE_CLIMBER = 'og-recap-sum-private';
const DELETED_CLIMBER = 'og-recap-sum-deleted';
const LOS_ANGELES = 'America/Los_Angeles';
const NOVEMBER = '2026-11';

type Answer = { statusCode: number; body: string | Buffer | undefined; headers: Record<string, unknown> };

async function call(
  handler: typeof handleOgProfileRecapSummary,
  path: string,
  query: Record<string, string> | string,
): Promise<Answer> {
  const answer: Answer = { statusCode: 0, body: undefined, headers: {} };
  const res = {
    writeHead(status: number, headers?: Record<string, unknown>) {
      answer.statusCode = status;
      Object.assign(answer.headers, headers ?? {});
    },
    end(body?: string | Buffer) {
      answer.body = body;
    },
    setHeader(name: string, value: unknown) {
      answer.headers[name] = value;
    },
  };
  const search = typeof query === 'string' ? query : new URLSearchParams(query).toString();
  const req = { method: 'GET', headers: {}, socket: { remoteAddress: '127.0.0.1' } } as unknown as IncomingMessage;
  await handler(req, res as unknown as ServerResponse, new URL(`http://localhost${path}?${search}`));
  return answer;
}

const summary = (query: Record<string, string> | string) =>
  call(handleOgProfileRecapSummary, '/og/profile-recap/summary', query);
const image = (query: Record<string, string> | string) => call(handleOgProfileRecap, '/og/profile-recap', query);

function unsigned(userId: string, extra: Record<string, string> = {}): Record<string, string> {
  return { userId, month: NOVEMBER, timeZone: LOS_ANGELES, ...extra };
}

/** The owner's signed link for November, or for `year` when one is named. */
function signedQuery({ userId, year }: { userId: string; year?: number }, now = Date.now()) {
  const span: ProfileRecapSpan = year === undefined ? { month: NOVEMBER } : { year };
  const link = createProfileRecapLink({ userId, ...span, timeZone: LOS_ANGELES, boardType: null }, now);
  if (!link) {
    throw new Error('expected a link');
  }
  return Object.fromEntries(new URL(link.url).searchParams);
}

async function insertNovemberSends(userId: string, count: number, prefix: string) {
  for (let index = 0; index < count; index += 1) {
    const day = String(2 + index).padStart(2, '0');
    await insertClimb(`${prefix}-climb-${index}`);
    await insertTick(`${prefix}-${index}`, userId, `${prefix}-climb-${index}`, {
      climbedAt: `2026-11-${day} 03:00:00`,
    });
  }
}

function json(answer: Answer): unknown {
  return JSON.parse(String(answer.body));
}

beforeAll(async () => {
  await insertUsers(CLIMBER, PRIVATE_CLIMBER);
  await db.insert(dbSchema.userProfiles).values({ userId: PRIVATE_CLIMBER, isPrivate: true });
});

beforeEach(async () => {
  vi.stubEnv('NEXTAUTH_SECRET', 'og-recap-summary-test-secret');
  resetOgFamilyLoadCaches();
  documentsRun.length = 0;
  factReads.length = 0;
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

describe('/og/profile-recap/summary', () => {
  it('is a family route', () => {
    expect(ogFamilyRouteFor('/og/profile-recap/summary')).toBe(handleOgProfileRecapSummary);
  });

  it('answers a public month with the card’s own numbers, kept by no cache', async () => {
    await insertNovemberSends(CLIMBER, 12, 'sum-pub');

    const answer = await summary(unsigned(CLIMBER));

    expect(answer.statusCode).toBe(200);
    expect(json(answer)).toEqual({
      displayName: CLIMBER,
      month: NOVEMBER,
      sends: 12,
      climbingDays: 12,
      soFar: false,
      profilePublic: true,
    });
    expect(answer.headers).toMatchObject({
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-store',
      'CDN-Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    });
    // The summary drew nothing itself; it only read and held the month.
    expect(renderFamily).not.toHaveBeenCalled();
  });

  it('holds the month for the image the unfurler fetches next: one read, two gates', async () => {
    await insertNovemberSends(CLIMBER, 4, 'sum-shared');

    await summary(unsigned(CLIMBER));
    const card = await image(unsigned(CLIMBER));

    expect(card.statusCode).toBe(200);
    expect(documentsRun).toEqual(['OgProfileGate', 'OgProfileGate']);
    expect(factReads).toEqual([{ userId: CLIMBER, viewerUserId: null }]);
  });

  it('answers a private, an unknown and a deleted account exactly as the image does', async () => {
    await insertNovemberSends(PRIVATE_CLIMBER, 12, 'sum-priv');
    await insertUsers(DELETED_CLIMBER);
    await insertNovemberSends(DELETED_CLIMBER, 3, 'sum-del');
    await db.delete(dbSchema.boardseshTicks).where(eq(dbSchema.boardseshTicks.userId, DELETED_CLIMBER));
    await db.delete(dbSchema.users).where(eq(dbSchema.users.id, DELETED_CLIMBER));

    const answers = [];
    for (const userId of [PRIVATE_CLIMBER, 'og-recap-sum-nobody', DELETED_CLIMBER]) {
      answers.push(await summary(unsigned(userId)), await image(unsigned(userId)));
    }
    // Status, headers and body all identical: nothing says which reason it was.
    for (const answer of answers) {
      expect(answer).toEqual(answers[0]);
    }
    expect(answers[0].statusCode).toBe(404);
    expect(factReads).toEqual([]);
  });

  it('opens a private profile’s month through the owner’s signed link, with the owner’s numbers', async () => {
    await insertNovemberSends(PRIVATE_CLIMBER, 3, 'sum-signed');

    const answer = await summary(signedQuery({ userId: PRIVATE_CLIMBER }));

    expect(answer.statusCode).toBe(200);
    expect(json(answer)).toMatchObject({
      displayName: PRIVATE_CLIMBER,
      sends: 3,
      climbingDays: 3,
      profilePublic: false,
    });
    expect(factReads).toEqual([{ userId: PRIVATE_CLIMBER, viewerUserId: PRIVATE_CLIMBER }]);
  });

  it.each([
    ['expired', () => signedQuery({ userId: PRIVATE_CLIMBER }, Date.now() - 25 * 60 * 60 * 1000)],
    ['moved to another month', () => ({ ...signedQuery({ userId: PRIVATE_CLIMBER }), month: '2026-10' })],
    ['stripped of its signature', () => ({ ...signedQuery({ userId: PRIVATE_CLIMBER }), sig: '' })],
  ])('refuses a link that is %s before any read, with the same 404', async (_label, query) => {
    await insertNovemberSends(PRIVATE_CLIMBER, 3, 'sum-tamper');
    const nobody = await summary(unsigned('og-recap-sum-nobody'));
    documentsRun.length = 0;

    const answer = await summary(query());

    expect(answer).toEqual(nobody);
    expect(documentsRun).toEqual([]);
    expect(factReads).toEqual([]);
  });

  it('answers 404 for a month with no visible send, after the gate', async () => {
    await insertClimb('sum-attempt-climb');
    await insertTick('sum-attempt', CLIMBER, 'sum-attempt-climb', {
      status: 'attempt',
      climbedAt: '2026-11-10 03:00:00',
    });

    expect((await summary(unsigned(CLIMBER))).statusCode).toBe(404);
    expect(documentsRun).toEqual(['OgProfileGate']);
  });

  it('answers the owner’s signed year link with the 404, though its image opens', async () => {
    await insertNovemberSends(PRIVATE_CLIMBER, 10, 'sum-year');
    const query = signedQuery({ userId: PRIVATE_CLIMBER, year: 2026 });
    expect(query.year).toBe('2026');
    expect(query.month).toBeUndefined();

    expect((await summary(query)).statusCode).toBe(404);
    expect(documentsRun).toEqual([]);
    expect((await image(query)).statusCode).toBe(200);
  });

  it.each([
    ['a user id with a slash', { userId: 'a/b', month: NOVEMBER }],
    ['a future month', { userId: CLIMBER, month: '2099-01' }],
    ['a year instead of a month', { userId: CLIMBER, month: '2026' }],
    ['an unknown board', { userId: CLIMBER, month: NOVEMBER, boardType: 'not-a-board' }],
    ['a year, which has an image and no page', { userId: CLIMBER, year: '2026', timeZone: LOS_ANGELES }],
  ])('answers 404, never 400 or 500, for %s', async (_label, query) => {
    const answer = await summary(query);
    expect(answer.statusCode).toBe(404);
    expect(documentsRun).toEqual([]);
  });
});

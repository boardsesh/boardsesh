import { randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  auroraWallSources,
  gymClaims,
  gyms,
  kilterWallSources,
  locationSyncGymSources,
  resourcePrivacy,
  userBoards,
  users,
} from '@boardsesh/db/schema';
import { QUANTUM_BOARD_FLAG } from '@boardsesh/board-config/capabilities';
import { AngleState, GymSnapshotFlag, type GymSnapshotRow, type GymSnapshotV1 } from '@boardsesh/gym-finder';
import { SYSTEM_BOARD_OWNER_ID } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { handleGymMapSnapshot } from '../handlers/gym-map-snapshot';
import { PUBLIC_JSON_FILE_CACHE_CONTROL } from '../handlers/public-json-file';
import { publicDataRouteFor } from '../handlers/public-data-routes';
import { resolveAnonymousBoardVisibility } from '../lib/gym-map-snapshot/anonymous-board-flags';
import { GYM_MAP_SNAPSHOT_TTL_MS, resetGymMapSnapshotCacheForTests } from '../lib/gym-map-snapshot/cache';

vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn(async () => {}) }));
vi.mock('../lib/gym-map-snapshot/anonymous-board-flags', () => ({ resolveAnonymousBoardVisibility: vi.fn() }));

const DECIDED = { flags: { [QUANTUM_BOARD_FLAG]: false }, shareable: true };
/** A released Quantum XL, so only the launch flag decides whether it shows. */
const QUANTUM_XL = { boardType: 'quantum', layoutId: 9101, sizeId: 9201, setIds: '1' };

type CapturedResponse = { status: number; headers: Record<string, string>; body: Buffer };

function callSnapshot(headers: Record<string, string> = {}, method = 'GET'): Promise<CapturedResponse> {
  const captured: Record<string, string> = {};
  const chunks: Buffer[] = [];
  let status = 0;
  return new Promise((resolve, reject) => {
    const res = {
      setHeader: (name: string, value: string) => {
        captured[name] = value;
      },
      writeHead: (code: number, headerBag?: Record<string, string | number>) => {
        status = code;
        for (const [name, value] of Object.entries(headerBag ?? {})) {
          captured[name] = String(value);
        }
      },
      end: (chunk?: Buffer | string) => {
        if (chunk) {
          chunks.push(Buffer.from(chunk));
        }
        resolve({ status, headers: captured, body: Buffer.concat(chunks) });
      },
    } as unknown as ServerResponse;
    const req = { method, headers, socket: { remoteAddress: '10.0.0.1' } } as unknown as IncomingMessage;
    handleGymMapSnapshot(req, res).catch(reject);
  });
}

function decode(response: CapturedResponse): GymSnapshotV1 {
  const raw = response.headers['Content-Encoding'] === 'gzip' ? gunzipSync(response.body) : response.body;
  return JSON.parse(raw.toString()) as GymSnapshotV1;
}

/** Spread fixtures over open ocean so no other gym in this worker's database shares a 4 dp cell. */
function randomPoint() {
  return { latitude: -60 + Math.random() * 10, longitude: -150 + Math.random() * 10 };
}

async function makePerson(): Promise<string> {
  const id = randomUUID();
  await db.insert(users).values({ id, email: `${id}@example.com`, name: 'Climber' });
  return id;
}

type GymOverrides = Partial<typeof gyms.$inferInsert>;

async function makeGym(overrides: GymOverrides = {}) {
  const slug = `snapshot-${randomUUID()}`;
  const [gym] = await db
    .insert(gyms)
    .values({
      uuid: randomUUID(),
      ownerId: SYSTEM_BOARD_OWNER_ID,
      name: slug,
      slug,
      isPublic: true,
      isListed: true,
      address: '1 Climb Street, Sydney, Australia',
      ...randomPoint(),
      ...overrides,
    })
    .returning();
  return gym;
}

type BoardOverrides = Partial<typeof userBoards.$inferInsert>;

async function addBoard(gymId: number, overrides: BoardOverrides = {}): Promise<string> {
  const uuid = randomUUID();
  await db.insert(userBoards).values({
    uuid,
    slug: uuid,
    name: 'Board',
    ownerId: SYSTEM_BOARD_OWNER_ID,
    gymId,
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    angle: 40,
    isPublic: true,
    ...overrides,
  });
  return uuid;
}

async function snapshotRows(): Promise<Map<string, GymSnapshotRow>> {
  const response = await callSnapshot();
  expect(response.status).toBe(200);
  return new Map(decode(response).gyms.map((row) => [row.slug, row]));
}

beforeEach(async () => {
  resetGymMapSnapshotCacheForTests();
  vi.mocked(resolveAnonymousBoardVisibility).mockResolvedValue(DECIDED);
  await db
    .insert(users)
    .values({ id: SYSTEM_BOARD_OWNER_ID, email: 'system@boardsesh.test', name: 'Boardsesh' })
    .onConflictDoNothing();
});

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(resolveAnonymousBoardVisibility).mockReset();
});

describe('which gyms and boards', () => {
  it('lists public, listed, live, unmerged, pinned gyms and nothing else', async () => {
    const listed = await makeGym();
    const target = await makeGym();
    const unlisted = await makeGym({ isListed: false });
    const privateGym = await makeGym({ isPublic: false });
    const deleted = await makeGym({ deletedAt: new Date() });
    const merged = await makeGym({ mergedIntoGymId: target.id });
    const pinless = await makeGym({ latitude: null, longitude: null });
    const rows = await snapshotRows();
    expect(rows.has(listed.slug ?? '')).toBe(true);
    expect(rows.has(target.slug ?? '')).toBe(true);
    for (const gym of [unlisted, privateGym, deleted, merged, pinless]) {
      expect(rows.has(gym.slug ?? '')).toBe(false);
    }
  });

  it('keeps private, unlisted, deleted, spray and gated boards out', async () => {
    const person = await makePerson();
    const gym = await makeGym();
    await addBoard(gym.id);
    await addBoard(gym.id, { isPublic: false });
    await addBoard(gym.id, { isUnlisted: true });
    await addBoard(gym.id, { deletedAt: new Date() });
    await addBoard(gym.id, { boardType: 'spray', ownerId: person });
    await addBoard(gym.id, { ...QUANTUM_XL, ownerId: person });
    const hidden = await addBoard(gym.id, { boardType: 'tension', ownerId: person, layoutId: 10, sizeId: 6 });
    await db
      .insert(resourcePrivacy)
      .values({ kind: 'board', resourceId: hidden, ownerId: person, audience: 'only_me' });

    const response = await callSnapshot();
    const snapshot = decode(response);
    const row = snapshot.gyms.find((candidate) => candidate.slug === gym.slug);
    expect(row?.boards).toEqual([[snapshot.boardTypes.indexOf('kilter'), 0, 0, 'd', AngleState.UNKNOWN, 0]]);
    expect(snapshot.boardTypes).not.toContain('spray');
    expect(snapshot.boardTypes).not.toContain('quantum');
  });

  it('shows a gated type once its flag is decided on', async () => {
    vi.mocked(resolveAnonymousBoardVisibility).mockResolvedValue({
      flags: { [QUANTUM_BOARD_FLAG]: true },
      shareable: true,
    });
    const gym = await makeGym();
    await addBoard(gym.id, { ...QUANTUM_XL, ownerId: await makePerson() });
    const snapshot = decode(await callSnapshot());
    expect(snapshot.boardTypes).toContain('quantum');
    expect(snapshot.gyms.find((row) => row.slug === gym.slug)?.boards).toHaveLength(1);
  });
});

describe('setup sources', () => {
  it('reads k, a, o, d and m from the provenance tables', async () => {
    const person = await makePerson();
    const gym = await makeGym();
    const kilter = await addBoard(gym.id, { layoutId: 8, sizeId: 17 });
    await db.insert(kilterWallSources).values({
      sourceKey: `kilter:${randomUUID()}`,
      sourceBoardUuid: kilter,
      gymUuid: randomUUID(),
      productLayoutUuid: randomUUID(),
      wallUuid: randomUUID(),
      layoutId: 8,
      sizeId: 17,
      setIds: '1,20',
    });
    const tension = { boardType: 'tension', layoutId: 11, sizeId: 6, angle: 45 };
    const wall = await addBoard(gym.id, { ...tension, isAngleAdjustable: false });
    await db.insert(auroraWallSources).values({
      sourceKey: `tension:${randomUUID()}`,
      sourceBoardUuid: wall,
      boardType: 'tension',
      gymUserId: 1,
      wallUuid: randomUUID(),
      serialNumber: 'SERIAL',
      layoutId: 11,
      sizeId: 6,
      setIds: '1',
    });
    await addBoard(gym.id, { boardType: 'grasshopper', layoutId: 4, sizeId: 3, ownerId: person });
    await addBoard(gym.id, { boardType: 'decoy', layoutId: 5, sizeId: 7 });
    await addBoard(gym.id, { boardType: 'moonboard', layoutId: 3, sizeId: 1 });

    const snapshot = decode(await callSnapshot());
    const typeIndex = (boardType: string) => snapshot.boardTypes.indexOf(boardType);
    const row = snapshot.gyms.find((candidate) => candidate.slug === gym.slug);
    expect(new Set(row?.boards.map((entry) => JSON.stringify(entry)))).toEqual(
      new Set(
        [
          [typeIndex('kilter'), 8, 17, 'k', AngleState.UNKNOWN, 0],
          [typeIndex('tension'), 11, 6, 'a', AngleState.FIXED, 45],
          [typeIndex('grasshopper'), 4, 3, 'o', AngleState.UNKNOWN, 0],
          [typeIndex('decoy'), 0, 0, 'd', AngleState.UNKNOWN, 0],
          [typeIndex('moonboard'), 0, 0, 'm', AngleState.UNKNOWN, 0],
        ].map((entry) => JSON.stringify(entry)),
      ),
    );
  });

  it('is a for a listed wall row, or a crawled gym whose board is no longer the pin sync guess', async () => {
    // The pin sync's Tension guess, and a crawled setup that differs from it.
    const guess = {
      boardType: 'tension',
      layoutId: 10,
      sizeId: 6,
      setIds: '12,13',
      angle: 40,
      isAngleAdjustable: true,
    };
    const crawledSetup = { ...guess, layoutId: 11, angle: 45, isAngleAdjustable: false };
    const stampCrawled = (gymId: number) => ({
      sourceKey: `tension:${randomUUID()}`,
      gymId,
      wallsCrawledAt: new Date(),
    });

    const crawledDiffers = await makeGym();
    const crawledEqualsGuess = await makeGym();
    const crawledNoWalls = await makeGym();
    const notCrawled = await makeGym();
    const listedWall = await makeGym();
    await addBoard(crawledDiffers.id, crawledSetup);
    // Same setup as the guess, set ids stored in another order.
    await addBoard(crawledEqualsGuess.id, { ...guess, setIds: '13,12' });
    // The crawl found no listed wall, so the guessed board stayed.
    await addBoard(crawledNoWalls.id, guess);
    await addBoard(notCrawled.id, crawledSetup);
    const listedBoard = await addBoard(listedWall.id, guess);
    await db
      .insert(locationSyncGymSources)
      .values([crawledDiffers, crawledEqualsGuess, crawledNoWalls].map((gym) => stampCrawled(gym.id)));
    await db.insert(auroraWallSources).values({
      sourceKey: `tension:${randomUUID()}`,
      sourceBoardUuid: listedBoard,
      boardType: 'tension',
      gymUserId: 1,
      wallUuid: randomUUID(),
      serialNumber: 'SERIAL',
      layoutId: 10,
      sizeId: 6,
      setIds: '12,13',
    });

    const rows = await snapshotRows();
    const boardOf = (gym: { slug: string | null }) => rows.get(gym.slug ?? '')?.boards[0]?.slice(1);
    const unconfirmed = [0, 0, 'd', AngleState.UNKNOWN, 0];
    expect(boardOf(crawledDiffers)).toEqual([11, 6, 'a', AngleState.FIXED, 45]);
    expect(boardOf(crawledEqualsGuess)).toEqual(unconfirmed);
    expect(boardOf(crawledNoWalls)).toEqual(unconfirmed);
    expect(boardOf(notCrawled)).toEqual(unconfirmed);
    expect(boardOf(listedWall)).toEqual([10, 6, 'a', AngleState.ADJUSTABLE, 0]);
  });

  it("ignores an unlisted wall row, one of another type, and another provider's crawl stamp", async () => {
    const setup = { boardType: 'tension', layoutId: 11, sizeId: 6, setIds: '1', angle: 45, isAngleAdjustable: false };
    const wallRow = (sourceBoardUuid: string, overrides: Partial<typeof auroraWallSources.$inferInsert>) => ({
      sourceKey: `tension:${randomUUID()}`,
      sourceBoardUuid,
      boardType: 'tension',
      gymUserId: 1,
      wallUuid: randomUUID(),
      serialNumber: 'SERIAL',
      layoutId: 11,
      sizeId: 6,
      setIds: '1',
      ...overrides,
    });
    const unlistedWall = await makeGym();
    const otherTypeWall = await makeGym();
    const otherProvider = await makeGym();
    await db
      .insert(auroraWallSources)
      .values([
        wallRow(await addBoard(unlistedWall.id, setup), { isListed: false }),
        wallRow(await addBoard(otherTypeWall.id, setup), { boardType: 'decoy' }),
      ]);
    await addBoard(otherProvider.id, setup);
    await db
      .insert(locationSyncGymSources)
      .values({ sourceKey: `decoy:${randomUUID()}`, gymId: otherProvider.id, wallsCrawledAt: new Date() });

    const rows = await snapshotRows();
    for (const gym of [unlistedWall, otherTypeWall, otherProvider]) {
      expect(rows.get(gym.slug ?? '')?.boards[0]?.slice(1)).toEqual([0, 0, 'd', AngleState.UNKNOWN, 0]);
    }
  });
});

describe('flags and privacy', () => {
  it('rounds a home wall to 2 dp before it leaves the server', async () => {
    const person = await makePerson();
    const point = randomPoint();
    const home = await makeGym({ ownerId: person, address: null, ...point });
    await addBoard(home.id, { ownerId: person });
    const row = (await snapshotRows()).get(home.slug ?? '');
    expect(row?.flags).toBe(GymSnapshotFlag.HOME_WALL | GymSnapshotFlag.APPROXIMATE);
    expect(row?.lat).toBe(Math.round(point.latitude * 100) / 100);
    expect(row?.lng).toBe(Math.round(point.longitude * 100) / 100);
  });

  it('keeps a home wall at 2 dp when its only board goes private', async () => {
    const person = await makePerson();
    const point = randomPoint();
    const home = await makeGym({ ownerId: person, address: null, ...point });
    await addBoard(home.id, { ownerId: person, isPublic: false });
    const row = (await snapshotRows()).get(home.slug ?? '');
    expect(row?.boards).toEqual([]);
    expect(row?.flags).toBe(GymSnapshotFlag.APPROXIMATE);
    expect([row?.lat, row?.lng]).toEqual([
      Math.round(point.latitude * 100) / 100,
      Math.round(point.longitude * 100) / 100,
    ]);
  });

  it('keeps a staff-run gym without an address exact, so it can be found', async () => {
    const staff = await makePerson();
    const point = randomPoint();
    const runByGym = await makeGym({ ownerId: staff, address: null, ...point });
    await db
      .insert(gymClaims)
      .values({ gymId: runByGym.id, claimantUserId: staff, method: 'admin', status: 'approved' });
    await addBoard(runByGym.id, { ownerId: staff });
    const row = (await snapshotRows()).get(runByGym.slug ?? '');
    expect(row?.flags).toBe(GymSnapshotFlag.RUN_BY_GYM);
    expect([row?.lat, row?.lng]).toEqual([
      Math.round(point.latitude * 1e5) / 1e5,
      Math.round(point.longitude * 1e5) / 1e5,
    ]);
  });

  it('flags run-by-gym, website and shared pins', async () => {
    const staff = await makePerson();
    // A 4 dp cell centre, so the twin 2 m away is always in the same cell.
    const { latitude, longitude } = randomPoint();
    const point = { latitude: Math.round(latitude * 1e4) / 1e4, longitude: Math.round(longitude * 1e4) / 1e4 };
    const runByGym = await makeGym({ ownerId: staff, website: 'https://example.com', ...point });
    await db
      .insert(gymClaims)
      .values({ gymId: runByGym.id, claimantUserId: staff, method: 'admin', status: 'approved' });
    const twin = await makeGym({ latitude: point.latitude + 0.00001, longitude: point.longitude });
    const rows = await snapshotRows();
    expect(rows.get(runByGym.slug ?? '')?.flags).toBe(
      GymSnapshotFlag.RUN_BY_GYM | GymSnapshotFlag.HAS_WEBSITE | GymSnapshotFlag.APPROXIMATE,
    );
    expect(rows.get(twin.slug ?? '')?.flags).toBe(GymSnapshotFlag.APPROXIMATE);
  });

  it('never sends uuids, owner ids, street lines or counts', async () => {
    const person = await makePerson();
    const gym = await makeGym({ ownerId: person, address: '7 Hidden Lane, Leeds, United Kingdom' });
    const board = await addBoard(gym.id, { ownerId: person });
    const response = await callSnapshot();
    const text = response.body.toString();
    for (const secret of [gym.uuid, person, board, 'Hidden Lane']) {
      expect(text).not.toContain(secret);
    }
    const row = (await snapshotRows()).get(gym.slug ?? '');
    expect(row && [row.locality, row.cc]).toEqual(['Leeds, United Kingdom', 'GB']);
  });

  it('sends a logo this backend serves as lg, and no key for an external or missing one', async () => {
    const uuid = randomUUID();
    // The upload's own file name: the gym's uuid, then the version's.
    const logoUrl = `/static/gym-logos/${uuid}.${randomUUID()}.png`;
    const served = await makeGym({ uuid, logoUrl });
    const external = await makeGym({ logoUrl: 'https://cdn.example.com/logo.png' });
    const none = await makeGym();
    const rows = await snapshotRows();
    expect(rows.get(served.slug ?? '')?.lg).toBe(logoUrl);
    expect(rows.get(external.slug ?? '')).not.toHaveProperty('lg');
    expect(rows.get(none.slug ?? '')).not.toHaveProperty('lg');
  });
});

describe('GET /gyms/map/v1.json', () => {
  it('is routed on the v1 path only', () => {
    expect(publicDataRouteFor('/gyms/map/v1.json')).toBeDefined();
    expect(publicDataRouteFor('/gyms/map/v2.json')).toBeUndefined();
  });

  it('serves gzip with the public cache policy, a weak content ETag and open CORS', async () => {
    await makeGym();
    const response = await callSnapshot({ 'accept-encoding': 'br, gzip' });
    expect(response.headers).toMatchObject({
      'Cache-Control': PUBLIC_JSON_FILE_CACHE_CONTROL,
      'Content-Encoding': 'gzip',
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      Vary: 'Accept-Encoding',
    });
    expect(response.headers['Access-Control-Allow-Credentials']).toBeUndefined();
    expect(response.headers.ETag).toMatch(/^W\/"[\w-]{32}-gz"$/);
    expect(decode(response).v).toBe(1);
  });

  it('answers 304 to a matching If-None-Match, either form, across codings, rebuilds and restarts', async () => {
    await makeGym();
    const plain = await callSnapshot();
    expect(plain.headers['Content-Encoding']).toBeUndefined();
    const gzipped = await callSnapshot({ 'accept-encoding': 'gzip' });
    // Another replica or a restart: no memo, a later clock, so a new generatedAt.
    resetGymMapSnapshotCacheForTests();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + GYM_MAP_SNAPSHOT_TTL_MS + 1 });
    const restarted = await callSnapshot();
    expect(decode(restarted).generatedAt).not.toBe(decode(plain).generatedAt);
    expect(restarted.headers.ETag).toBe(plain.headers.ETag);
    for (const tag of [plain.headers.ETag, gzipped.headers.ETag.replace(/^W\//, '')]) {
      const revalidated = await callSnapshot({ 'if-none-match': tag, 'accept-encoding': 'gzip' });
      expect(revalidated.status).toBe(304);
      expect(revalidated.body.length).toBe(0);
      expect(revalidated.headers['Cache-Control']).toBe(PUBLIC_JSON_FILE_CACHE_CONTROL);
    }
    expect((await callSnapshot({ 'if-none-match': '"stale"' })).status).toBe(200);

    await makeGym();
    vi.setSystemTime(Date.now() + GYM_MAP_SNAPSHOT_TTL_MS + 1);
    const changed = await callSnapshot({ 'if-none-match': plain.headers.ETag });
    expect(changed.status).toBe(200);
    expect(changed.headers.ETag).not.toBe(plain.headers.ETag);
  });

  it('sends no body to HEAD and a preflight answer to OPTIONS', async () => {
    const head = await callSnapshot({}, 'HEAD');
    expect(head.status).toBe(200);
    expect(head.body.length).toBe(0);
    expect(Number(head.headers['Content-Length'])).toBeGreaterThan(0);
    const preflight = await callSnapshot({}, 'OPTIONS');
    expect(preflight.status).toBe(204);
    expect(preflight.headers['Access-Control-Allow-Headers']).toBe('If-None-Match');
  });

  it('marks the file no-store when a flag evaluation fell back', async () => {
    vi.mocked(resolveAnonymousBoardVisibility).mockResolvedValue({
      flags: { [QUANTUM_BOARD_FLAG]: false },
      shareable: false,
    });
    const response = await callSnapshot();
    expect(response.status).toBe(200);
    expect(response.headers['Cache-Control']).toBe('no-store');
  });

  it('answers 503 no-store when the build fails, and recovers on the next request', async () => {
    vi.mocked(resolveAnonymousBoardVisibility).mockRejectedValueOnce(new Error('boom'));
    const failed = await callSnapshot();
    expect(failed.status).toBe(503);
    expect(failed.headers['Cache-Control']).toBe('no-store');
    expect((await callSnapshot()).status).toBe(200);
  });
});

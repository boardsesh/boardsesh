import { describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import {
  gymClaims,
  gymMembers,
  gyms,
  kilterWallSources,
  locationSyncGymSources,
  userBoards,
} from '@boardsesh/db/schema';
import { boardUuidForSource, gymUuidForSource, SYSTEM_USER_ID } from '@boardsesh/location-sync';
import { upsertKilterWallSources, type WallSourceMapping } from './locations-sync';
import type { KilterReferencePull } from './reference-pull';

function localDatabaseUrl(): string | null {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl || !URL.canParse(databaseUrl)) {
    return null;
  }
  const { protocol, hostname } = new URL(databaseUrl);
  return ['postgres:', 'postgresql:'].includes(protocol) && ['localhost', '127.0.0.1', 'postgres'].includes(hostname)
    ? databaseUrl
    : null;
}

const databaseUrl = localDatabaseUrl();
type Db = ReturnType<typeof drizzle>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const gymUuid = 'kilter-fixture-gym';
const gymKey = `kilter:${gymUuid}`;
const productName = 'Kilter Board Original';
const humanId = '11111111-1111-4111-8111-111111111111';

// One missing key leaves 20 of 21 previously listed walls intact. The same
// gym still has other valid walls, so its missing wall qualifies for cleanup.
function mapping(index: number): WallSourceMapping {
  const wallUuid = `wall-${index}`;
  const sourceKey = `${gymKey}:${wallUuid}`;
  return {
    sourceKey,
    sourceBoardUuid: boardUuidForSource(sourceKey),
    gymUuid,
    wallUuid,
    productLayoutUuid: '27',
    layoutId: 1,
    sizeId: 27,
    setIds: '1,20',
  };
}

const missing = mapping(0);
const retained = Array.from({ length: 20 }, (_, index) => mapping(index + 1));
const allWalls = [missing, ...retained];

function reference(mappings: WallSourceMapping[] = retained): KilterReferencePull {
  return {
    locationSnapshot: { removedGymUuids: [], removedWallUuids: [] },
    products: [{ id: productName, productName, isListed: true }],
    productLayouts: [
      {
        productLayoutUuid: '27',
        productName,
        isListed: true,
        edgeLeft: 0,
        edgeRight: 144,
        edgeBottom: 12,
        edgeTop: 156,
      },
    ],
    holds: [],
    difficultyGrades: [],
    gyms: [
      {
        id: gymUuid,
        gymUuid,
        name: 'Fixture Gym',
        address: null,
        city: null,
        country: null,
        countryCode: null,
        postalCode: null,
        latitude: 45,
        longitude: -71,
        instagramUsername: null,
        gymLogo: null,
        bannerLogo: null,
        isListed: true,
      },
    ],
    walls: mappings.map(({ wallUuid, productLayoutUuid }) => ({
      id: wallUuid,
      wallUuid,
      gymUuid,
      name: 'Fixture wall',
      productName,
      productLayoutUuid,
      isAdjustable: true,
      minAngle: null,
      maxAngle: null,
      angleIncrements: null,
      angle: 40,
      serialNumber: null,
      accumulatedHoldSetValue: 3,
      isListed: true,
      createdAt: null,
    })),
  };
}

async function seed(tx: Tx) {
  // Shadow the real catalog. Neither existing rows nor their sequences should
  // participate in a test of whole-snapshot coverage or disappearance.
  for (const name of [
    'gyms',
    'gym_claims',
    'gym_members',
    'location_sync_gym_sources',
    'user_boards',
    'kilter_wall_sources',
  ]) {
    const table = sql.identifier(name);
    await tx.execute(sql`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS INCLUDING INDEXES)`);
  }
  await tx.execute(sql`SET LOCAL search_path TO pg_temp`);
  await tx.insert(gyms).values({
    id: 1,
    uuid: gymUuidForSource(gymKey),
    name: 'Fixture Gym',
    ownerId: SYSTEM_USER_ID,
    latitude: 45,
    longitude: -71,
  });
  await tx.insert(locationSyncGymSources).values({ sourceKey: gymKey, gymId: 1 });
  await tx.insert(userBoards).values(
    allWalls.map((wall, index) => ({
      id: index + 1,
      uuid: wall.sourceBoardUuid,
      slug: wall.wallUuid,
      ownerId: SYSTEM_USER_ID,
      boardType: 'kilter',
      layoutId: wall.layoutId,
      sizeId: wall.sizeId,
      setIds: wall.setIds,
      name: 'Fixture wall',
      isOwned: false,
      gymId: 1,
    })),
  );
  await tx.insert(kilterWallSources).values(allWalls);
}

async function withCatalog(check: (tx: Tx) => Promise<void>) {
  const client = postgres(databaseUrl ?? '', { max: 1, prepare: false });
  const rollback = new Error('rollback');
  try {
    await drizzle(client).transaction(async (tx) => {
      await seed(tx);
      await check(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) {
      throw error;
    }
  } finally {
    await client.end();
  }
}

// A tuple's physical location changes even on an UPDATE to identical values.
// Assert protected rows have no new versions, including the wall mapping.
async function state(tx: Tx) {
  const [row] = await tx
    .select({
      sourceListed: kilterWallSources.isListed,
      boardUnlisted: userBoards.isUnlisted,
      boardDeleted: userBoards.deletedAt,
      boardPublic: userBoards.isPublic,
      sourceVersion: sql<string>`${kilterWallSources}.ctid::text`,
      boardVersion: sql<string>`${userBoards}.ctid::text`,
      gymVersion: sql<string>`${gyms}.ctid::text`,
    })
    .from(kilterWallSources)
    .innerJoin(userBoards, eq(userBoards.uuid, kilterWallSources.sourceBoardUuid))
    .innerJoin(gyms, eq(gyms.id, 1))
    .where(eq(kilterWallSources.sourceKey, missing.sourceKey));
  expect(row).toBeDefined();
  return row;
}

const protections: Array<[string, (tx: Tx) => Promise<unknown>]> = [
  ['edited gym', (tx) => tx.update(gyms).set({ syncFrozenAt: new Date() })],
  ['legacy website without a freeze marker', (tx) => tx.update(gyms).set({ website: 'https://example.org' })],
  ['legacy hours', (tx) => tx.update(gyms).set({ hours: 'Monday 9–5' })],
  ['gym editor', (tx) => tx.insert(gymMembers).values({ id: 1, userId: humanId, gymId: 1, role: 'editor' })],
  ['custom board timer', (tx) => tx.update(userBoards).set({ timerName: 'Front' }).where(eq(userBoards.id, 2))],
  ['custom gym reporting zone', (tx) => tx.update(gyms).set({ reportingTimeZone: 'Australia/Sydney' })],
  ['user-owned gym', (tx) => tx.update(gyms).set({ ownerId: humanId })],
  [
    'approved claim with system ownership',
    (tx) =>
      tx.insert(gymClaims).values({ id: 1, gymId: 1, claimantUserId: humanId, method: 'admin', status: 'approved' }),
  ],
  [
    'pending claim',
    (tx) =>
      tx.insert(gymClaims).values({ id: 1, gymId: 1, claimantUserId: humanId, method: 'admin', status: 'pending' }),
  ],
  ['edited board', (tx) => tx.update(userBoards).set({ syncFrozenAt: new Date() }).where(eq(userBoards.id, 1))],
  ['edited sibling board', (tx) => tx.update(userBoards).set({ syncFrozenAt: new Date() }).where(eq(userBoards.id, 2))],
  ['user-owned board', (tx) => tx.update(userBoards).set({ ownerId: humanId }).where(eq(userBoards.id, 1))],
  ['detached board', (tx) => tx.update(userBoards).set({ gymId: null }).where(eq(userBoards.id, 1))],
  ['moved gym alias', (tx) => tx.update(locationSyncGymSources).set({ gymId: 2 })],
  [
    'merged board',
    (tx) => tx.update(userBoards).set({ mergedIntoBoardUuid: retained[0].sourceBoardUuid }).where(eq(userBoards.id, 1)),
  ],
  [
    'board that survived a merge',
    (tx) => tx.update(userBoards).set({ mergedIntoBoardUuid: missing.sourceBoardUuid }).where(eq(userBoards.id, 2)),
  ],
  [
    'gym that survived a merge',
    (tx) => tx.insert(gyms).values({ id: 2, uuid: 'twin', name: 'Twin', ownerId: SYSTEM_USER_ID, mergedIntoGymId: 1 }),
  ],
];

describe.skipIf(!databaseUrl)('Kilter wall cleanup in a local Postgres transaction', () => {
  it('unlists only the missing board and its source once, preserving the gym and history', async () => {
    await withCatalog(async (tx) => {
      const before = await state(tx);
      await upsertKilterWallSources(tx, retained, reference());
      const after = await state(tx);
      expect(after).toMatchObject({
        sourceListed: false,
        boardUnlisted: true,
        boardPublic: true,
        boardDeleted: null,
        gymVersion: before.gymVersion,
      });
      expect(
        await tx.select({ uuid: userBoards.uuid }).from(userBoards).where(eq(userBoards.isUnlisted, true)),
      ).toEqual([{ uuid: missing.sourceBoardUuid }]);
      await upsertKilterWallSources(tx, retained, reference());
      expect(await state(tx)).toEqual(after);
    });
  });

  it.each(protections)('protects the directory and source for this case — %s', async (_, protect) => {
    await withCatalog(async (tx) => {
      await protect(tx);
      const before = await state(tx);
      await upsertKilterWallSources(tx, retained, reference());
      expect(await state(tx)).toEqual(before);
    });
  });

  it('skips cleanup when a listed wall was filtered out of the local install mappings', async () => {
    await withCatalog(async (tx) => {
      const before = await state(tx);
      await upsertKilterWallSources(tx, retained, reference(allWalls));
      expect(await state(tx)).toEqual(before);
    });
  });

  it('preserves missing walls when too few existing source identities survive', async () => {
    await withCatalog(async (tx) => {
      const partial = retained.slice(1);
      const before = await state(tx);
      await upsertKilterWallSources(tx, partial, reference(partial));
      expect(await state(tx)).toEqual(before);
    });
  });
});

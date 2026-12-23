import { describe, it as vitestIt, expect, beforeAll, beforeEach, afterAll } from 'vite-plus/test';
import { v4 as uuidv4 } from 'uuid';
import { eq, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { socialGymQueries } from '../graphql/resolvers/social/gyms';
import { shownPinDistanceSql } from '../graphql/resolvers/social/gym-home-wall-pin';
import { resetAllRateLimits } from '../utils/rate-limiter';

/**
 * `searchGyms` near a point, on real PostGIS: radius, order and distance use
 * the pin each viewer is shown (gym-home-wall-pin.ts). A home wall counts at
 * its 2 dp pin for everyone but its lister.
 *
 * The test schema has no `gyms.location`. This file adds PostGIS and the column
 * to its worker's database when the server offers the extension (CI's
 * test-backend image does) and takes them away again afterwards. The local
 * docker-compose.test.yml database is plain postgres:15, so there it skips.
 */

const SKIP_REASON =
  'No PostGIS on this test database: the local docker-compose.test.yml runs plain postgres:15. CI runs this file.';

const LISTER = 'home-pin-postgis-lister';
const STRANGER = 'home-pin-postgis-stranger';
// 47.0044, 8.0044 shows as 47.00, 8.00, about 590 m away.
const HOME = { latitude: 47.0044, longitude: 8.0044 };
const HOME_PIN = { latitude: 47, longitude: 8 };
// 334 m north of the home wall's pin, and 369 m from its exact point.
const ADDRESSED = { latitude: 47.003, longitude: 8.0 };

let postgisReady = false;
let createdExtension = false;
let addedColumn = false;

const it = (name: string, handler: () => Promise<void>) =>
  vitestIt(name, async (testContext) => {
    if (!postgisReady) {
      testContext.skip(SKIP_REASON);
      return;
    }
    await handler();
  });

const rowsOf = async (statement: ReturnType<typeof sql>) => Array.from(await db.execute(statement));

beforeAll(async () => {
  if ((await rowsOf(sql`SELECT 1 FROM pg_available_extensions WHERE name = 'postgis'`)).length === 0) {
    return;
  }
  if ((await rowsOf(sql`SELECT 1 FROM pg_extension WHERE extname = 'postgis'`)).length === 0) {
    await db.execute(sql`CREATE EXTENSION postgis`);
    createdExtension = true;
  }
  const locationColumn = sql`SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'gyms' AND column_name = 'location'`;
  if ((await rowsOf(locationColumn)).length === 0) {
    await db.execute(sql`ALTER TABLE gyms ADD COLUMN location geography(Point, 4326)`);
    addedColumn = true;
  }
  postgisReady = true;
});

afterAll(async () => {
  // Put the worker's database back the way the shared schema made it.
  if (createdExtension) {
    await db.execute(sql`DROP EXTENSION postgis CASCADE`);
  } else if (addedColumn) {
    await db.execute(sql`ALTER TABLE gyms DROP COLUMN location`);
  }
});

let homeUuid: string;
let addressedUuid: string;

async function insertGym(ownerId: string, name: string, address: string | null, pin: typeof HOME) {
  const uuid = uuidv4();
  await db
    .insert(dbSchema.gyms)
    .values({ uuid, slug: uuid, ownerId, name, address, ...pin, isPublic: true, isListed: true });
  await db.execute(
    sql`UPDATE gyms SET location = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography WHERE uuid = ${uuid}`,
  );
  return uuid;
}

beforeEach(async () => {
  if (!postgisReady) {
    return;
  }
  resetAllRateLimits();
  await db.execute(
    sql`TRUNCATE TABLE "gym_claims", "gym_owner_reassignments", "user_boards", "gyms" RESTART IDENTITY CASCADE`,
  );
  for (const id of [LISTER, STRANGER]) {
    await db.execute(sql`
      INSERT INTO "users" (id, email, name, created_at, updated_at)
      VALUES (${id}, ${id + '@test.com'}, ${'User ' + id}, now(), now())
      ON CONFLICT (id) DO NOTHING
    `);
  }
  homeUuid = await insertGym(LISTER, 'Garage Wall', null, HOME);
  addressedUuid = await insertGym(STRANGER, 'Shed Wall', '12 Upper Street', ADDRESSED);
});

const anonCtx = (): ConnectionContext =>
  ({ connectionId: `home-pin-postgis-anon-${uuidv4()}`, isAuthenticated: false }) as ConnectionContext;
const authCtx = (userId: string): ConnectionContext =>
  ({ connectionId: `home-pin-postgis-${uuidv4()}`, isAuthenticated: true, userId }) as ConnectionContext;

async function nearUuids(ctx: ConnectionContext, point: typeof HOME, radiusKm: number) {
  const result = (await socialGymQueries.searchGyms(null, { input: { ...point, radiusKm } }, ctx)) as {
    gyms: Array<{ uuid: string }>;
    totalCount: number;
  };
  expect(result.totalCount).toBe(result.gyms.length);
  return result.gyms.map((gym) => gym.uuid);
}

describe('searchGyms near a point, on PostGIS', () => {
  it('leaves out a home wall whose exact point is in range but whose 2 dp pin is not', async () => {
    expect(await nearUuids(anonCtx(), HOME, 0.3)).not.toContain(homeUuid);
    expect(await nearUuids(authCtx(STRANGER), HOME, 0.3)).not.toContain(homeUuid);
    // Its lister searches on the exact point they listed.
    expect(await nearUuids(authCtx(LISTER), HOME, 0.3)).toContain(homeUuid);
  });

  it('takes in a home wall whose 2 dp pin is in range though its exact point is not', async () => {
    expect(await nearUuids(anonCtx(), HOME_PIN, 0.3)).toContain(homeUuid);
    expect(await nearUuids(authCtx(LISTER), HOME_PIN, 0.3)).not.toContain(homeUuid);
  });

  it('orders by the distance to the pin each viewer is shown', async () => {
    expect(await nearUuids(authCtx(STRANGER), HOME_PIN, 1)).toEqual([homeUuid, addressedUuid]);
    expect(await nearUuids(authCtx(LISTER), HOME_PIN, 1)).toEqual([addressedUuid, homeUuid]);
  });

  it('measures distance_meters to the 2 dp pin, and to the exact point for the lister', async () => {
    const query = ADDRESSED;
    const [row] = await rowsOf(sql`
      SELECT
        ${shownPinDistanceSql(query.longitude, query.latitude, undefined)} AS anonymous,
        ${shownPinDistanceSql(query.longitude, query.latitude, STRANGER)} AS stranger,
        ${shownPinDistanceSql(query.longitude, query.latitude, LISTER)} AS lister,
        ST_Distance(ST_MakePoint(${HOME_PIN.longitude}, ${HOME_PIN.latitude})::geography,
          ST_MakePoint(${query.longitude}, ${query.latitude})::geography) AS to_pin,
        ST_Distance(location, ST_MakePoint(${query.longitude}, ${query.latitude})::geography) AS to_exact
      FROM gyms WHERE ${eq(dbSchema.gyms.uuid, homeUuid)}
    `);
    const distances = row as Record<'anonymous' | 'stranger' | 'lister' | 'to_pin' | 'to_exact', number>;

    expect(Number(distances.anonymous)).toBe(Number(distances.to_pin));
    expect(Number(distances.stranger)).toBe(Number(distances.to_pin));
    expect(Number(distances.lister)).toBe(Number(distances.to_exact));
    expect(Number(distances.to_pin)).toBeGreaterThan(320);
    expect(Number(distances.to_pin)).toBeLessThan(345);
    expect(Number(distances.to_exact)).toBeGreaterThan(355);
  });

  it('keeps an addressed gym on its exact point for everyone', async () => {
    expect(await nearUuids(anonCtx(), ADDRESSED, 0.1)).toEqual([addressedUuid]);
  });
});

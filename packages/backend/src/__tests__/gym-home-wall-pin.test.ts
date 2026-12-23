import { describe, it, expect, beforeEach } from 'vite-plus/test';
import { v4 as uuidv4 } from 'uuid';
import { inArray, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import {
  HOME_WALL_COORDINATE_DECIMALS,
  ROUNDED_PIN_MAX_OFFSET_METERS,
  decimalDigitPattern,
  gymHasRoundedPin,
  hasPlaceableAddress,
  hasRoundedPin,
  listingHasRoundedPin,
  roundCoordinate,
  roundedCoordinateSql,
  roundedPinSql,
  shownGymPin,
} from '../graphql/resolvers/social/gym-home-wall-pin';
import { distanceMeters } from '@boardsesh/db/queries';

/**
 * The home-wall pin rule. These cases are the cached gym map snapshot's
 * (#8967, @boardsesh/gym-finder's rounded-pin.test.ts and snapshot.test.ts),
 * so the backend and the snapshot cannot disagree on which gyms are home walls.
 * The SQL twin runs against the plain test Postgres, the same rule row by row.
 */

const SYSTEM_OWNER = '00000000-0000-0000-0000-000000000000';
const CLIMBER = 'home-pin-climber';
const STAFF = 'home-pin-staff';

describe('hasPlaceableAddress (same cases as the snapshot)', () => {
  it.each<[string | null, boolean]>([
    ['12 Rue de Rivoli, Paris', true],
    ['SW1A 1AA', true],
    ['٣ شارع', true],
    ['Paris', false],
    [',', false],
    ['​', false],
    ['‎ ​', false],
    [null, false],
  ])('%j places the gym: %s', (address, expected) => {
    expect(hasPlaceableAddress(address)).toBe(expected);
  });
});

describe('hasRoundedPin (same cases as the snapshot)', () => {
  it("rounds a person's listing that nobody runs and no address places", () => {
    expect(hasRoundedPin({ personListed: true, runByGym: false, address: 'Islington, London' })).toBe(true);
    expect(hasRoundedPin({ personListed: true, runByGym: false, address: null })).toBe(true);
  });

  it('keeps a staff-run, addressed or Boardsesh-listed pin exact', () => {
    expect(hasRoundedPin({ personListed: true, runByGym: true, address: null })).toBe(false);
    expect(hasRoundedPin({ personListed: true, runByGym: false, address: '12 Upper Street' })).toBe(false);
    expect(hasRoundedPin({ personListed: false, runByGym: false, address: null })).toBe(false);
  });

  it('reads a listing state the same way', () => {
    expect(listingHasRoundedPin('CLIMBER_LISTED', 'London')).toBe(true);
    expect(listingHasRoundedPin('RUN_BY_GYM', 'London')).toBe(false);
    expect(listingHasRoundedPin('UNCLAIMED', 'London')).toBe(false);
  });
});

describe('shownGymPin', () => {
  it('rounds to 2 dp, about a kilometre, and keeps a missing coordinate missing', () => {
    expect(HOME_WALL_COORDINATE_DECIMALS).toBe(2);
    expect(shownGymPin({ latitude: 51.507351, longitude: -0.127758 }, true)).toEqual({
      latitude: 51.51,
      longitude: -0.13,
    });
    expect(shownGymPin({ latitude: 51.507351, longitude: -0.127758 }, false)).toEqual({
      latitude: 51.507351,
      longitude: -0.127758,
    });
    expect(shownGymPin({ latitude: null, longitude: 8 }, true)).toEqual({ latitude: null, longitude: 8 });
  });

  it('never moves a pin further than the offset the radius searches widen by', () => {
    // The worst case: just inside the corner of a 0.01° cell at the equator.
    const exact = { latitude: 0.00499, longitude: 0.00499 };
    const shown = shownGymPin(exact, true);
    expect(shown).toEqual({ latitude: 0, longitude: 0 });
    const offset = distanceMeters(exact, { latitude: 0, longitude: 0 });
    expect(offset).toBeGreaterThan(780);
    expect(offset).toBeLessThan(ROUNDED_PIN_MAX_OFFSET_METERS);
  });
});

describe('decimalDigitPattern', () => {
  it('holds every decimal digit there is', () => {
    // The class is built from code points up to U+1FFFF; nothing past it is a digit.
    const digitsPastTheClass: number[] = [];
    for (let codePoint = 0x20000; codePoint <= 0x10ffff; codePoint += 1) {
      if (/\p{Nd}/u.test(String.fromCodePoint(codePoint))) {
        digitsPastTheClass.push(codePoint);
      }
    }
    expect(digitsPastTheClass).toEqual([]);
    expect(new RegExp(decimalDigitPattern(), 'u').test('١')).toBe(true);
    expect(new RegExp(decimalDigitPattern(), 'u').test('x')).toBe(false);
  });
});

describe('the SQL twin on real rows', () => {
  const insertUser = (id: string) =>
    db.execute(sql`
      INSERT INTO "users" (id, email, name, created_at, updated_at)
      VALUES (${id}, ${id + '@test.com'}, ${'User ' + id}, now(), now())
      ON CONFLICT (id) DO NOTHING
    `);

  const insertGym = async (ownerId: string, address: string | null) => {
    const uuid = uuidv4();
    const [gym] = await db
      .insert(dbSchema.gyms)
      .values({ uuid, slug: uuid, ownerId, name: 'Wall', address, latitude: 47.0044, longitude: 8.0044 })
      .returning({ id: dbSchema.gyms.id, ownerId: dbSchema.gyms.ownerId, address: dbSchema.gyms.address });
    return gym;
  };

  beforeEach(async () => {
    await db.execute(sql`TRUNCATE TABLE "gym_claims", "gym_owner_reassignments", "gyms" RESTART IDENTITY CASCADE`);
    await Promise.all([SYSTEM_OWNER, CLIMBER, STAFF].map(insertUser));
  });

  it('agrees with hasRoundedPin and gymHasRoundedPin on every kind of listing', async () => {
    const cases = [
      { ownerId: CLIMBER, address: null, runByGym: false },
      { ownerId: CLIMBER, address: 'Islington, London', runByGym: false },
      { ownerId: CLIMBER, address: '‎ ​', runByGym: false },
      { ownerId: CLIMBER, address: '12 Upper Street', runByGym: false },
      { ownerId: CLIMBER, address: '٣ شارع', runByGym: false },
      { ownerId: CLIMBER, address: 'मकान ४', runByGym: false },
      { ownerId: STAFF, address: null, runByGym: true },
      { ownerId: SYSTEM_OWNER, address: null, runByGym: false },
    ];
    const gyms = [];
    for (const listing of cases) {
      const gym = await insertGym(listing.ownerId, listing.address);
      if (listing.runByGym) {
        await db
          .insert(dbSchema.gymClaims)
          .values({ gymId: gym.id, claimantUserId: listing.ownerId, method: 'admin', status: 'approved' });
      }
      gyms.push({ ...gym, expected: hasRoundedPin({ personListed: listing.ownerId !== SYSTEM_OWNER, ...listing }) });
    }

    const rows = await db
      .select({ id: dbSchema.gyms.id, roundedPin: roundedPinSql() })
      .from(dbSchema.gyms)
      .where(
        inArray(
          dbSchema.gyms.id,
          gyms.map((gym) => gym.id),
        ),
      );
    const fromSql = new Map(rows.map((row) => [row.id, row.roundedPin]));

    expect(gyms.map((gym) => fromSql.get(gym.id))).toEqual(gyms.map((gym) => gym.expected));
    expect(await Promise.all(gyms.map((gym) => gymHasRoundedPin(gym)))).toEqual(gyms.map((gym) => gym.expected));
    expect(gyms.map((gym) => gym.expected)).toEqual([true, true, true, false, false, false, false, false]);
  });

  it('rounds coordinates to the same value in SQL as in JS, halves and negatives included', async () => {
    const values = [47.005, -33.865, 8.125, 151.215, -0.125, 0.005, -0.005, 179.995, -179.995, 89.995, -89.995];
    for (let step = 0; step < 400; step += 1) {
      values.push(Number((Math.sin(step) * 180).toFixed(6)), (step - 200) / 400 + 0.005);
    }
    const rowsSql = sql.join(
      values.map((value, position) => sql`(${value}::float8, ${position}::int)`),
      sql`, `,
    );
    const result = await db.execute(
      sql`SELECT ${roundedCoordinateSql(sql`value`)} AS rounded FROM (VALUES ${rowsSql}) AS input(value, position) ORDER BY position`,
    );
    const fromSql = Array.from(result as Iterable<{ rounded: number }>).map((row) => Number(row.rounded));

    // `+ 0` folds JS's -0 into 0, which is what Postgres returns; they are the same number.
    expect(fromSql).toEqual(values.map((value) => roundCoordinate(value, HOME_WALL_COORDINATE_DECIMALS) + 0));
  });
});

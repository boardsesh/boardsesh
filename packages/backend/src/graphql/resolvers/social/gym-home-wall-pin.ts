import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { distanceMeters } from '@boardsesh/db/queries';
import { SYSTEM_BOARD_OWNER_ID } from '@boardsesh/db/queries/constants';
import * as dbSchema from '@boardsesh/db/schema';
import type { GymListingState } from '@boardsesh/shared-schema';
import { gymIdsRunByStaff, ownerHoldsClaimOrHandoverColumn } from './gym-run-by-staff';

// ============================================
// Home-wall pins: where a gym is said to be
// ============================================
//
// A home wall is a listing a person made, that its staff do not run, with no
// address that places it on its own. Its pin is the only thing that locates
// it, and it may be someone's house, so it leaves at 2 dp (about a kilometre)
// for every viewer who cannot edit the gym. Its editors get the exact pin:
// the gym form loads it and saves it back.
//
// The rule is the cached gym map snapshot's (#8967): `hasRoundedPin` and
// `hasPlaceableAddress` in @boardsesh/gym-finder's finder-gym.ts. That package
// is not on main yet. Once it is, import those from it and delete the copies
// here; gym-home-wall-pin.test.ts pins the same cases so the two cannot drift.
//
// Anything measured from a pin is measured from the pin the viewer is shown:
// a distance, a radius match, a nearest-first order. Measured from the exact
// point instead, a few searches from known spots would put it back together.

/** Decimal places a home wall's pin keeps: about 1.1 km north-south. */
export const HOME_WALL_COORDINATE_DECIMALS = 2;

/**
 * The furthest a 2 dp pin sits from the true point: half the diagonal of a
 * 0.01° cell, 787 m at the equator and less everywhere else. A radius match
 * against exact coordinates widens by this so it finds every home wall whose
 * shown pin is inside the radius.
 */
export const ROUNDED_PIN_MAX_OFFSET_METERS = 800;

/** The snapshot encoder's rounding: `Math.round` on the scaled value. */
export function roundCoordinate(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * The address can place the gym on its own: once whitespace and invisible
 * format characters (zero-width spaces, bidi marks) are gone, it still holds a
 * digit, a house number or a postcode. "Paris", "," and a lone zero-width
 * space place nothing, so they leave the pin as the only locator.
 */
export function hasPlaceableAddress(address: string | null | undefined): boolean {
  const visible = (address ?? '').replace(/[\s\p{Cf}]/gu, '');
  return /\p{Nd}/u.test(visible);
}

/** A person listed it, does not run it as a gym and gave no address that places it. */
export function hasRoundedPin(gym: {
  personListed: boolean;
  runByGym: boolean;
  address: string | null | undefined;
}): boolean {
  return gym.personListed && !gym.runByGym && !hasPlaceableAddress(gym.address);
}

/** {@link hasRoundedPin} on a listing state, which already says who listed it and who runs it. */
export function listingHasRoundedPin(listingState: GymListingState, address: string | null | undefined): boolean {
  return hasRoundedPin({
    personListed: listingState !== 'UNCLAIMED',
    runByGym: listingState === 'RUN_BY_GYM',
    address,
  });
}

export type GymPin = { latitude: number | null; longitude: number | null };

/** The pin to show: the exact one, or its 2 dp point when `rounded`. */
export function shownGymPin(gym: GymPin, rounded: boolean): GymPin {
  if (!rounded) {
    return { latitude: gym.latitude, longitude: gym.longitude };
  }
  return {
    latitude: gym.latitude == null ? null : roundCoordinate(gym.latitude, HOME_WALL_COORDINATE_DECIMALS),
    longitude: gym.longitude == null ? null : roundCoordinate(gym.longitude, HOME_WALL_COORDINATE_DECIMALS),
  };
}

/**
 * Whether one gym row shows a rounded pin to people who can't edit it. Reads
 * who runs it only when the answer depends on it: a synced listing or a
 * placeable address settles it without a query.
 */
export async function gymHasRoundedPin(
  gym: Pick<typeof dbSchema.gyms.$inferSelect, 'id' | 'ownerId' | 'address'>,
): Promise<boolean> {
  const personListed = gym.ownerId !== SYSTEM_BOARD_OWNER_ID;
  if (!personListed || hasPlaceableAddress(gym.address)) {
    return false;
  }
  const runByStaff = await gymIdsRunByStaff([gym.id]);
  return hasRoundedPin({ personListed, runByGym: runByStaff.has(gym.id), address: gym.address });
}

/**
 * The pin one viewer sees on a gym read: exact for its editors, 2 dp for
 * everyone else when it is a home wall. `viewerCanEdit` must be false on any
 * read that is the same for every viewer, such as a directory page.
 */
export function gymPinShownTo(
  gym: GymPin & { address: string | null },
  listingState: GymListingState,
  viewerCanEdit: boolean,
): GymPin {
  return shownGymPin(gym, !viewerCanEdit && listingHasRoundedPin(listingState, gym.address));
}

/**
 * A self-linked board must sit within `radiusMeters` of the gym. For a home
 * wall that is measured from its shown pin, widened by the rounding: the app
 * stamps the pin the climber was shown onto their new board, and a check
 * against the exact point would answer yes or no about where the house is.
 * Returns the distance it measured, or null when the board is too far or
 * either side has no coordinates.
 */
export async function selfLinkDistance(
  gym: Pick<typeof dbSchema.gyms.$inferSelect, 'id' | 'ownerId' | 'address' | 'latitude' | 'longitude'>,
  board: GymPin,
  radiusMeters: number,
): Promise<number | null> {
  if (board.latitude == null || board.longitude == null || gym.latitude == null || gym.longitude == null) {
    return null;
  }
  const roundedPin = await gymHasRoundedPin(gym);
  const pin = roundedPin
    ? {
        latitude: roundCoordinate(gym.latitude, HOME_WALL_COORDINATE_DECIMALS),
        longitude: roundCoordinate(gym.longitude, HOME_WALL_COORDINATE_DECIMALS),
      }
    : { latitude: gym.latitude, longitude: gym.longitude };
  const distance = distanceMeters({ latitude: board.latitude, longitude: board.longitude }, pin);
  return distance <= radiusMeters + (roundedPin ? ROUNDED_PIN_MAX_OFFSET_METERS : 0) ? distance : null;
}

/** Who a proximity match answers to. Undefined: matching whose results stay on the server. */
/**
 * Who a match list is for. `fromRoundedPin`: the centre is itself a home
 * wall's 2 dp pin, so every match allows for its rounding as well.
 */
export type PinAudience = { viewerUserId: string | undefined; fromRoundedPin?: boolean } | undefined;

/**
 * How far past a radius a match may sit for `audience`: the rounding of the
 * row's 2 dp pin, plus the centre's when that is a 2 dp pin as well. A
 * duplicate check that allows it never misses a wall that may be in range.
 */
export function roundingSlackMeters(audience: PinAudience, rowPinRounded: boolean): number {
  if (audience === undefined) {
    return 0;
  }
  const centreSlack = audience.fromRoundedPin ? ROUNDED_PIN_MAX_OFFSET_METERS : 0;
  return centreSlack + (rowPinRounded ? ROUNDED_PIN_MAX_OFFSET_METERS : 0);
}

/**
 * Each row with coordinates, measured from `center` to the pin its audience is
 * shown: a home wall's 2 dp pin unless the viewer owns it (`pinRounded`). Rows
 * carry `roundedPin` from {@link roundedPinSql}. The SQL box that read them
 * must be wide enough that no row whose shown pin passes the radius test is
 * left out: the radius plus {@link ROUNDED_PIN_MAX_OFFSET_METERS}, twice that
 * when the test itself allows the rounding.
 */
export function measureFromShownPins<Row extends GymPin & { ownerId: string; roundedPin: boolean }>(
  rows: readonly Row[],
  center: { latitude: number; longitude: number },
  audience: PinAudience,
) {
  return rows.flatMap((row) => {
    const pinRounded = audience !== undefined && row.roundedPin && row.ownerId !== audience.viewerUserId;
    const { latitude, longitude } = shownGymPin(row, pinRounded);
    if (latitude == null || longitude == null) {
      return [];
    }
    const distance = distanceMeters(center, { latitude, longitude });
    return [{ ...row, latitude, longitude, pinRounded, distanceMeters: distance }];
  });
}

// ---- SQL twins, for queries that filter or order on the pin ----

/** Every decimal digit is in the first two planes; the test checks the rest of Unicode. */
const LAST_DIGIT_CODE_POINT = 0x1ffff;
let decimalDigitClass: string | undefined;

/**
 * `\p{Nd}` as a Postgres regex bracket expression of code-point ranges, built
 * from the same JS regex `hasPlaceableAddress` uses. Postgres's own
 * `[[:digit:]]` depends on the database locale and can miss Arabic-Indic or
 * Devanagari digits, which would round a gym the JS rule keeps exact.
 */
export function decimalDigitPattern(): string {
  if (decimalDigitClass === undefined) {
    const ranges: string[] = [];
    let start: number | null = null;
    for (let codePoint = 0; codePoint <= LAST_DIGIT_CODE_POINT + 1; codePoint += 1) {
      const isDigit = codePoint <= LAST_DIGIT_CODE_POINT && /\p{Nd}/u.test(String.fromCodePoint(codePoint));
      if (isDigit && start === null) {
        start = codePoint;
      } else if (!isDigit && start !== null) {
        ranges.push(`${String.fromCodePoint(start)}-${String.fromCodePoint(codePoint - 1)}`);
        start = null;
      }
    }
    decimalDigitClass = `[${ranges.join('')}]`;
  }
  return decimalDigitClass;
}

/** {@link hasRoundedPin} over a `gyms` row, for a WHERE, ORDER BY or select list. */
export function roundedPinSql(): SQL<boolean> {
  const { gyms } = dbSchema;
  return sql<boolean>`(${gyms.ownerId} <> ${SYSTEM_BOARD_OWNER_ID} AND NOT coalesce(${gyms.address} ~ ${decimalDigitPattern()}, false) AND NOT ${ownerHoldsClaimOrHandoverColumn()})`;
}

/** `roundCoordinate(column, 2)` in Postgres: the same float8 steps, so the same answer. */
export function roundedCoordinateSql(column: SQLWrapper): SQL<number> {
  const factor = sql.raw(String(10 ** HOME_WALL_COORDINATE_DECIMALS));
  return sql<number>`(floor(${column} * ${factor} + 0.5::float8) / ${factor})`;
}

/** `gyms.location` as viewers are shown it: a home wall's 2 dp point, every other gym's own. PostGIS. */
function shownLocationSql(): SQL {
  const { gyms } = dbSchema;
  return sql`(CASE WHEN ${roundedPinSql()} THEN ST_MakePoint(${roundedCoordinateSql(gyms.longitude)}, ${roundedCoordinateSql(gyms.latitude)})::geography ELSE ${gyms}.location END)`;
}

/**
 * The gym's shown pin is within `radiusMeters` of the point. The first test is
 * the exact location widened by the rounding, so the spatial index still
 * narrows the scan; the second decides on the shown pin alone.
 */
export function shownPinWithinSql(longitude: number, latitude: number, radiusMeters: number): SQL {
  const point = sql`ST_MakePoint(${longitude}, ${latitude})::geography`;
  return sql`ST_DWithin(${dbSchema.gyms}.location, ${point}, ${radiusMeters + ROUNDED_PIN_MAX_OFFSET_METERS}) AND ST_DWithin(${shownLocationSql()}, ${point}, ${radiusMeters})`;
}

/** Metres from the point to the gym's shown pin. */
export function shownPinDistanceSql(longitude: number, latitude: number): SQL {
  return sql`ST_Distance(${shownLocationSql()}, ST_MakePoint(${longitude}, ${latitude})::geography)`;
}

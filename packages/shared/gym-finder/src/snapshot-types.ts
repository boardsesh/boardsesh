/**
 * The gym map snapshot, version 1: the wire format of
 * `GET https://ws.boardsesh.com/gyms/map/v1.json`.
 *
 * One cached JSON file holds every pinned, public, listed gym, so the finder
 * can draw pins, rows, filter counts and gym-name matches without a query per
 * pan. The backend encodes it; web and app decode it. Both sides import these
 * types, so a change here is a wire change: add a v2 path, never edit v1 in
 * place.
 *
 * ```jsonc
 * {
 *   "v": 1,
 *   "generatedAt": "2026-12-21T09:00:00.000Z",
 *   "boardTypes": ["kilter", "tension", "moonboard"],   // typeIndex points here
 *   "gyms": [
 *     {
 *       "slug": "eustonwall",
 *       "name": "EustonWall Climbing Centre",
 *       "lat": 51.52653, "lng": -0.13868,              // 5 dp; 2 dp for a home wall
 *       "cc": "GB",                                      // ISO 3166-1 alpha-2, or null
 *       "locality": "Regents Place, London",             // ≤ 40 chars, or null
 *       "flags": 9,                                      // RUN_BY_GYM | HAS_WEBSITE
 *       "boards": [
 *         [0, 1, 10, "k", 0, 0],                         // Kilter, layout 1, size 10, Kilter import
 *         [1, 0, 0, "d", 0, 0],                          // Tension, Aurora default nobody read yet
 *         [1, 10, 6, "a", 2, 45]                         // Tension, crawled, fixed at 45°
 *       ]
 *     }
 *   ]
 * }
 * ```
 *
 * Left out on purpose (privacy and size): uuids, owner identity, any count of
 * people, activity, street addresses, spray boards, unlisted/private/merged/
 * deleted gyms and gyms without a pin. Data-honesty rules for reading a board
 * entry are on {@link GymSnapshotBoard}.
 */

/** Served path, relative to the backend origin. */
export const GYM_SNAPSHOT_PATH = '/gyms/map/v1.json';

export const GYM_SNAPSHOT_VERSION = 1;

/** The whole file. */
export interface GymSnapshotV1 {
  v: typeof GYM_SNAPSHOT_VERSION;
  /** ISO-8601 UTC instant the backend built this file. */
  generatedAt: string;
  /** Board type names (`BoardName` values, never spray). A board's `typeIndex` indexes this array. */
  boardTypes: string[];
  gyms: GymSnapshotRow[];
}

/** One gym. */
export interface GymSnapshotRow {
  /** Gym page slug. The place card resolves the gym with `GET_GYM_BY_SLUG`. */
  slug: string;
  name: string;
  /** Latitude, 5 dp (2 dp when `HOME_WALL` is set, rounded at the source). */
  lat: number;
  /** Longitude, same precision as `lat`. */
  lng: number;
  /** ISO 3166-1 alpha-2 country code, upper case; null when unknown. */
  cc: string | null;
  /** Last two address parts, at most 40 characters; null when the gym has no address. */
  locality: string | null;
  /** Bit set of {@link GymSnapshotFlag} values. */
  flags: number;
  /** Listed boards, spray excluded. May be empty. */
  boards: GymSnapshotBoard[];
}

/** Bits in {@link GymSnapshotRow.flags}. */
export const GymSnapshotFlag = {
  /** Listing state `RUN_BY_GYM`: the gym's staff run it. */
  RUN_BY_GYM: 1,
  /** Climber-listed, no address, exactly one board. Hidden by default, labelled "Home wall". */
  HOME_WALL: 2,
  /** Shares its 4 dp coordinates with another listed gym: no directions, distance reads "About". */
  APPROXIMATE: 4,
  /** The gym has a website (fetched on the place card, not carried here). */
  HAS_WEBSITE: 8,
} as const;

export type GymSnapshotFlagBit = (typeof GymSnapshotFlag)[keyof typeof GymSnapshotFlag];

/**
 * Where a board's setup came from. One letter on the wire.
 *
 * - `k` a `kilter_wall_sources` row (Kilter import)
 * - `a` an `aurora_wall_sources` row on a gym whose walls were crawled
 * - `o` set up by a person on Boardsesh (owner is not the system user, no wall source)
 * - `d` an Aurora default nobody has read yet
 * - `m` a MoonBoard sync row
 */
export type BoardSetupSourceCode = 'k' | 'a' | 'o' | 'd' | 'm';

export const BOARD_SETUP_SOURCE_CODES: readonly BoardSetupSourceCode[] = ['k', 'a', 'o', 'd', 'm'];

/** The GraphQL `UserBoard.setupSource` enum value for each wire code. */
export const SETUP_SOURCE_BY_CODE = {
  k: 'KILTER_IMPORT',
  a: 'AURORA_CRAWL',
  o: 'OWNER',
  d: 'DEFAULT',
  m: 'MOONBOARD_SYNC',
} as const satisfies Record<BoardSetupSourceCode, string>;

export type BoardSetupSource = (typeof SETUP_SOURCE_BY_CODE)[BoardSetupSourceCode];

/** Angle knowledge for a board. Only an Aurora crawl (`src = 'a'`) knows; every other source sends 0. */
export const AngleState = {
  UNKNOWN: 0,
  ADJUSTABLE: 1,
  FIXED: 2,
} as const;

export type AngleStateCode = (typeof AngleState)[keyof typeof AngleState];

/**
 * One board: `[typeIndex, layoutId, sizeId, src, angleState, angle]`, always six entries.
 *
 * - `layoutId` / `sizeId` are real only for a confirmed setup (`src` k, a, o); otherwise 0.
 * - `angleState` / `angle` are real only for `src = 'a'`; otherwise 0. `angle` is the fixed
 *   angle when `angleState` is FIXED. Clients never show a bare degree number for any
 *   other combination.
 */
export type GymSnapshotBoard = readonly [
  typeIndex: number,
  layoutId: number,
  sizeId: number,
  src: BoardSetupSourceCode,
  angleState: AngleStateCode,
  angle: number,
];

export function hasGymFlag(flags: number, flag: GymSnapshotFlagBit): boolean {
  return (flags & flag) === flag;
}

export function isBoardSetupSourceCode(value: unknown): value is BoardSetupSourceCode {
  return typeof value === 'string' && (BOARD_SETUP_SOURCE_CODES as readonly string[]).includes(value);
}

export function isAngleStateCode(value: unknown): value is AngleStateCode {
  return value === AngleState.UNKNOWN || value === AngleState.ADJUSTABLE || value === AngleState.FIXED;
}

/** Layout and size may be shown and filtered on only for these sources (verdict §4.1 rule 1). */
export function isConfirmedSetup(src: BoardSetupSourceCode): boolean {
  return src === 'k' || src === 'a' || src === 'o';
}

/**
 * Shallow envelope check: right version and the three top-level fields. It
 * does not validate every row; the slice-2a decoder does that.
 */
export function isGymSnapshotV1(value: unknown): value is GymSnapshotV1 {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const envelope = value as Partial<Record<keyof GymSnapshotV1, unknown>>;
  return (
    envelope.v === GYM_SNAPSHOT_VERSION &&
    typeof envelope.generatedAt === 'string' &&
    Array.isArray(envelope.boardTypes) &&
    Array.isArray(envelope.gyms)
  );
}

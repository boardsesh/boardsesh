/**
 * The gym map snapshot, version 1: the wire format of
 * `GET https://ws.boardsesh.com/gyms/map/v1.json`.
 *
 * One cached JSON file holds every pinned, public, listed gym, so the finder
 * can draw pins, rows, filter counts and gym-name matches without a query per
 * pan. The backend encodes it; web and app decode it. Both sides import these
 * types, so a change here is a wire change.
 *
 * Evolving v1. Installed app bundles read this file for months, so a v1 reader
 * tolerates what a newer encoder may add:
 *
 * - unknown top-level keys and unknown row keys are ignored;
 * - unknown flag bits are ignored ({@link hasGymFlag} tests one bit);
 * - a board tuple may grow: readers use only its first six entries;
 * - an unknown `src` letter reads as `d`: unconfirmed, no layout or size;
 * - an unknown `angleState` reads as UNKNOWN, with no angle;
 * - a `typeIndex` outside `boardTypes`, or a board type the reader does not
 *   know, skips that board and keeps the gym.
 *
 * {@link decodeSnapshotBoard} applies the board rules. So new keys, flag bits,
 * `src` letters, angle states, board types and trailing tuple entries all stay
 * in v1. Changing the meaning, type or position of a field that exists, or
 * removing one, is a v2: a new path served beside v1 until old bundles age out.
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
 *       "lg": "/static/gym-logos/<uuid>.<uuid>.png",     // optional: the gym's logo, backend-relative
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
 * people, activity, street addresses, external logo URLs, spray boards,
 * unlisted/private/merged/deleted gyms and gyms without a pin. Data-honesty
 * rules for reading a board entry are on {@link GymSnapshotBoard}.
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
  /**
   * The gym's logo: a backend-relative `/static/gym-logos/` path, resolved
   * against the backend origin (`finderLogoUrl`). The key is left out when the
   * gym has no logo or only an external one, so a gym without one costs no
   * bytes. The upload's file name starts with the gym's uuid; the public gym
   * page serves the same URL. Added within v1: older readers ignore it.
   */
  lg?: string;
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
 * One board: `[typeIndex, layoutId, sizeId, src, angleState, angle]`. Today's encoder
 * writes six entries; a later v1 encoder may append more, which readers skip.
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
  ...later: unknown[],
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

/** An unknown `src` letter reads as `d`: unconfirmed, so no layout or size is shown. */
export function readSetupSource(value: unknown): BoardSetupSourceCode {
  return isBoardSetupSourceCode(value) ? value : 'd';
}

/** An unknown angle state reads as UNKNOWN. */
export function readAngleState(value: unknown): AngleStateCode {
  return isAngleStateCode(value) ? value : AngleState.UNKNOWN;
}

/** One board as a reader may use it, after the v1 tolerance rules. */
export interface DecodedSnapshotBoard {
  /** A board type the reader knows (`BoardName`). */
  boardType: string;
  /** 0 unless the setup is confirmed (`src` k, a or o). */
  layoutId: number;
  /** 0 unless the setup is confirmed. */
  sizeId: number;
  src: BoardSetupSourceCode;
  /** UNKNOWN unless an Aurora crawl (`src` a) read it. */
  angleState: AngleStateCode;
  /**
   * The fixed angle in whole degrees, 1–90. Undefined unless `angleState` is
   * FIXED with a usable angle: a FIXED board without one reads "fixed" with no
   * number, never "0°".
   */
  angle: number | undefined;
}

const wholeNumberOrZero = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;

/** Steepest angle a board can be set to; anything past it is bad data. */
const MAX_BOARD_ANGLE = 90;

/** A wire angle rounded to whole degrees, or undefined when it is not a usable angle (0, negative, over 90, not a number). */
function readFixedAngle(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }
  const degrees = Math.round(value);
  return degrees > 0 && degrees <= MAX_BOARD_ANGLE ? degrees : undefined;
}

/**
 * Reads one board entry under the v1 tolerance rules (file header). Returns
 * null for a board the reader must skip: not a tuple of at least six entries,
 * a `typeIndex` outside `boardTypes`, or a board type `isKnownBoardType`
 * rejects. The gym itself stays. Never shows more than the source can know:
 * layout and size only for a confirmed setup, an angle only for a crawled,
 * fixed board, rounded to whole degrees and only between 1 and 90.
 */
export function decodeSnapshotBoard(
  entry: unknown,
  boardTypes: readonly unknown[],
  isKnownBoardType: (boardType: string) => boolean,
): DecodedSnapshotBoard | null {
  if (!Array.isArray(entry) || entry.length < 6) {
    return null;
  }
  const [typeIndex, layoutId, sizeId, rawSrc, rawAngleState, angle] = entry as unknown[];
  const boardType = typeof typeIndex === 'number' && Number.isInteger(typeIndex) ? boardTypes[typeIndex] : undefined;
  if (typeof boardType !== 'string' || !isKnownBoardType(boardType)) {
    return null;
  }
  const src = readSetupSource(rawSrc);
  const confirmed = isConfirmedSetup(src);
  const angleState = src === 'a' ? readAngleState(rawAngleState) : AngleState.UNKNOWN;
  return {
    boardType,
    layoutId: confirmed ? wholeNumberOrZero(layoutId) : 0,
    sizeId: confirmed ? wholeNumberOrZero(sizeId) : 0,
    src,
    angleState,
    angle: angleState === AngleState.FIXED ? readFixedAngle(angle) : undefined,
  };
}

/**
 * The finder's own row types: one gym and its boards, as every surface reads
 * them after `decodeGymSnapshot` has applied the data-honesty rules.
 */
import { toBoardName } from '@boardsesh/board-config';
import { CATALOGUE_BOARD_TYPES } from '@boardsesh/board-constants';
import type { BoardName } from '@boardsesh/shared-schema';
import type { BoardSetupSourceCode } from './snapshot-types';

/** Board types the finder lists and filters: the catalogue, so never spray walls. */
export const FINDER_BOARD_TYPES: readonly BoardName[] = CATALOGUE_BOARD_TYPES.map(toBoardName).filter(
  (boardType): boardType is BoardName => boardType !== null && boardType !== 'spray',
);

const FINDER_BOARD_TYPE_SET: ReadonlySet<string> = new Set(FINDER_BOARD_TYPES);

/** A board type this client can name and filter. Any other board is skipped (snapshot v1 rules). */
export function isFinderBoardType(boardType: string): boolean {
  return FINDER_BOARD_TYPE_SET.has(boardType);
}

export interface FinderBoard {
  boardType: string;
  /**
   * Where the setup came from; null for a board known only from your own gyms
   * (`mergeOwnGyms`), whose source this client has not been told.
   */
  src: BoardSetupSourceCode | null;
  /** The layout and size are known (`src` k, a, o). */
  confirmed: boolean;
  /** Null unless `confirmed`. */
  layoutId: number | null;
  /** Null unless `confirmed`. */
  sizeId: number | null;
  /** Null unless an Aurora crawl read it (`src` a). */
  angleState: 'adjustable' | 'fixed' | null;
  /** Degrees, only when `angleState` is `fixed`. */
  fixedAngle: number | null;
}

export interface FinderGym {
  slug: string;
  name: string;
  lat: number;
  lng: number;
  countryCode: string | null;
  /** "Regents Place, London"; null when the gym has no address. */
  locality: string | null;
  runByGym: boolean;
  homeWall: boolean;
  /** Shares its spot with another gym: no directions, distance reads "About". */
  approximate: boolean;
  hasWebsite: boolean;
  /**
   * The gym's logo as a backend-relative `/static/gym-logos/` path, never an
   * external URL; null without one. The row and card models resolve it
   * (`finderLogoUrl`).
   */
  logoPath: string | null;
  boards: FinderBoard[];
  /** Distinct board types, catalogue order (Kilter, Tension, MoonBoard, then the rest). */
  boardTypes: string[];
  /** `mine`: added or updated from your own gyms, newer than the snapshot. */
  origin: 'snapshot' | 'mine';
}

/** Five decimal places (about 1 m) for a gym, two (about 1 km) for a home wall: what the backend sends. */
export const GYM_COORDINATE_DECIMALS = 5;
export const HOME_WALL_COORDINATE_DECIMALS = 2;
/** Two gyms on the same 4 dp spot (about 11 m) are one approximate pin. */
const SAME_SPOT_DECIMALS = 4;
export const LOCALITY_MAX_CHARS = 40;

/**
 * Decimal places kept on a coordinate that leaves the device (a query, a URL):
 * three is about 110 m, enough for any radius and too coarse to say where a
 * person is standing. The web URL hash uses 2.
 */
export const COORDINATE_DECIMALS = 3;

/** The package's one rounding helper: pins, spots, URLs and queries all use it. */
export function roundCoordinate(value: number, decimals: number = COORDINATE_DECIMALS): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * The centre of a coordinate's 4 dp spot. Every gym on one spot shares it, so
 * the map reads a pin's cluster cell from it and a cell edge never splits a spot.
 */
export function spotCentre(lat: number, lng: number): { lat: number; lng: number } {
  return { lat: roundCoordinate(lat, SAME_SPOT_DECIMALS), lng: roundCoordinate(lng, SAME_SPOT_DECIMALS) };
}

export function spotKey(lat: number, lng: number): string {
  const centre = spotCentre(lat, lng);
  return `${centre.lat},${centre.lng}`;
}

/** Steepest angle a board can be set to; anything past it is bad data. */
const MAX_BOARD_ANGLE = 90;

/**
 * A fixed angle worth printing: whole degrees from 1 to 90, else null. On the
 * wire 0 means "not sent", so a board is never shown as "fixed at 0°". The
 * snapshot path gets the same rule from the seed's `decodeSnapshotBoard`; this
 * covers the card's `gymBoards` read.
 */
export function usableFixedAngle(angle: number | null | undefined): number | null {
  if (typeof angle !== 'number' || !Number.isFinite(angle)) {
    return null;
  }
  const degrees = Math.round(angle);
  return degrees > 0 && degrees <= MAX_BOARD_ANGLE ? degrees : null;
}

/** Trimmed text, or null for anything blank or not a string. */
export function presentText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Code-unit order, the same on every engine (`localeCompare` is not). */
export function compareText(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

/** A board type's place in the catalogue (Kilter, Tension, MoonBoard, ...); unknown types last. */
export const catalogueRank = (boardType: string): number => {
  const rank = CATALOGUE_BOARD_TYPES.indexOf(boardType);
  return rank === -1 ? CATALOGUE_BOARD_TYPES.length : rank;
};

/** Distinct board types in catalogue order (Kilter, Tension, MoonBoard, then the rest). */
export function distinctBoardTypes(boards: readonly FinderBoard[]): string[] {
  if (boards.length <= 1) {
    // Most gyms have one board: skip the set and the sort on the decode path.
    return boards.map((board) => board.boardType);
  }
  return [...new Set(boards.map((board) => board.boardType))].sort(
    (left, right) => catalogueRank(left) - catalogueRank(right) || compareText(left, right),
  );
}

/**
 * A home wall someone else listed: hidden until "Show home walls" is on. Your
 * own gyms (`origin: 'mine'`) never are, so you always see what you listed.
 */
export function isHiddenHomeWall(gym: { homeWall?: boolean; origin?: FinderGym['origin'] }): boolean {
  return gym.homeWall === true && gym.origin !== 'mine';
}

/**
 * The address can place the gym on its own: once whitespace and invisible
 * format characters (zero-width spaces, bidi marks) are gone, it still holds a
 * digit, a house number or a postcode. "Paris", "," and a lone zero-width
 * space place nothing, so they leave the pin as the only locator. The snapshot
 * encoder's pin rule; `mergeOwnGyms` applies the same rule to your own gyms.
 */
export function hasPlaceableAddress(address: string | null | undefined): boolean {
  const visible = (address ?? '').replace(/[\s\p{Cf}]/gu, '');
  return /\p{Nd}/u.test(visible);
}

/**
 * A person listed it, does not run it as a gym and gave no address that
 * places it, so it may be their home: its pin never leaves at better than
 * {@link HOME_WALL_COORDINATE_DECIMALS} dp (about a kilometre), whatever its
 * boards. A staff-run or system listing wants to be found and keeps its exact
 * pin. The snapshot encoder's rule, and the app's for gyms read from elsewhere.
 */
export function hasRoundedPin(gym: {
  personListed: boolean;
  runByGym: boolean;
  address: string | null | undefined;
}): boolean {
  return gym.personListed && !gym.runByGym && !hasPlaceableAddress(gym.address);
}

/**
 * {@link hasRoundedPin} on a listing state (`UNCLAIMED`, `CLIMBER_LISTED`,
 * `RUN_BY_GYM`). A missing or unknown state reads as a person's listing:
 * rounding a pin that didn't need it costs a kilometre, the other way costs
 * someone's address.
 */
export function listingHasRoundedPin(
  listingState: string | null | undefined,
  address: string | null | undefined,
): boolean {
  return hasRoundedPin({
    personListed: listingState !== 'UNCLAIMED',
    runByGym: listingState === 'RUN_BY_GYM',
    address,
  });
}

/** The last two comma-separated parts of an address, at most 40 characters. */
export function localityFromAddress(address: string | null | undefined): string | null {
  const parts = (address ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.slice(-2).join(', ').slice(0, LOCALITY_MAX_CHARS) : null;
}

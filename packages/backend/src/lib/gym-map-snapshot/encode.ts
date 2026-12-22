import {
  AngleState,
  GYM_SNAPSHOT_VERSION,
  GymSnapshotFlag,
  gymLogoPath,
  isConfirmedSetup,
  type AngleStateCode,
  type GymSnapshotBoard,
  type GymSnapshotRow,
  type GymSnapshotV1,
} from '@boardsesh/gym-finder';
import { isBoardConfigVisible, type BoardVisibilityFlags } from '@boardsesh/board-config/visibility';
import { DEFAULT_ANGLE } from '@boardsesh/location-sync';
import { SUPPORTED_BOARDS } from '@boardsesh/shared-schema';
import { classifyBoardSetupSource } from '../board-setup-source';
import { countryCodeFromAddress, localityFromAddress } from './address-parts';
import type { GymMapBoardRow, GymMapGymRow } from './query';

/** Board types the finder shows: every supported board but spray walls, in catalogue order. */
const FINDER_BOARD_TYPES: readonly string[] = SUPPORTED_BOARDS.filter((boardType) => boardType !== 'spray');

function roundCoordinate(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  // `|| 0` folds -0 into 0 so a rounded pin never prints as "-0".
  return Math.round(value * scale) / scale || 0;
}

/** Cell key for "shares its 4 dp coordinates with another listed gym". */
function approximateCellKey(gym: GymMapGymRow): string {
  return `${Math.round(gym.latitude * 1e4)}:${Math.round(gym.longitude * 1e4)}`;
}

function groupBoardsByGym(boards: readonly GymMapBoardRow[]): Map<number, GymMapBoardRow[]> {
  const byGym = new Map<number, GymMapBoardRow[]>();
  for (const board of boards) {
    const grouped = byGym.get(board.gymId);
    if (grouped) {
      grouped.push(board);
    } else {
      byGym.set(board.gymId, [board]);
    }
  }
  return byGym;
}

/** Whether an anonymous visitor is offered this board in the finder: no spray, no gated type or unreleased setup. */
function isFinderBoard(board: GymMapBoardRow, visibilityFlags: BoardVisibilityFlags): boolean {
  return (
    FINDER_BOARD_TYPES.includes(board.boardType) &&
    isBoardConfigVisible(
      { boardType: board.boardType, layoutId: board.layoutId, sizeId: board.sizeId, setIds: board.setIds },
      visibilityFlags,
    )
  );
}

/**
 * A crawled fixed angle as whole degrees in 1–90; anything else is 0, which
 * clients read as a fixed wall with no number. The sync writes
 * {@link DEFAULT_ANGLE} for a fixed wall that reported 0 or nothing and keeps
 * no record that it did, so that value is never published as measured. A real
 * fixed wall at exactly that angle loses its number: understated, never made up.
 */
function wireAngle(angle: number): number {
  const degrees = Math.round(angle);
  const inRange = Number.isFinite(degrees) && degrees >= 1 && degrees <= 90;
  return inRange && degrees !== DEFAULT_ANGLE ? degrees : 0;
}

/** `[typeIndex, layoutId, sizeId, src, angleState, angle]`, with every field a source cannot vouch for zeroed. */
function encodeBoard(board: GymMapBoardRow, typeIndex: number): GymSnapshotBoard {
  const src = classifyBoardSetupSource(board);
  const confirmed = isConfirmedSetup(src);
  let angleState: AngleStateCode = AngleState.UNKNOWN;
  if (src === 'a') {
    angleState = board.isAngleAdjustable ? AngleState.ADJUSTABLE : AngleState.FIXED;
  }
  return [
    typeIndex,
    confirmed ? board.layoutId : 0,
    confirmed ? board.sizeId : 0,
    src,
    angleState,
    angleState === AngleState.FIXED ? wireAngle(board.angle) : 0,
  ];
}

/**
 * Entries for one gym. A default or MoonBoard-sync entry carries nothing but
 * its type, so repeats of one say nothing a single entry does not (a MoonBoard
 * gym with two synthetic rows is one MoonBoard we know nothing about) and are
 * collapsed. Confirmed boards stay one entry per board.
 */
function encodeGymBoards(boards: readonly GymMapBoardRow[], typeIndexByName: ReadonlyMap<string, number>) {
  const encoded: GymSnapshotBoard[] = [];
  const seenUnconfirmed = new Set<string>();
  for (const board of boards) {
    const entry = encodeBoard(board, typeIndexByName.get(board.boardType) ?? 0);
    if (!isConfirmedSetup(entry[3])) {
      const key = entry.join(':');
      if (seenUnconfirmed.has(key)) {
        continue;
      }
      seenUnconfirmed.add(key);
    }
    encoded.push(entry);
  }
  return encoded;
}

/**
 * The address can place the gym on its own: once whitespace and invisible
 * format characters (zero-width spaces, bidi marks) are gone, it still holds a
 * digit, a house number or a postcode. "Paris", "," and a lone zero-width
 * space place nothing, so they leave the pin as the only locator.
 */
function hasPlaceableAddress(address: string | null): boolean {
  const visible = (address ?? '').replace(/[\s\p{Cf}]/gu, '');
  return /\p{Nd}/u.test(visible);
}

/**
 * A person listed it, gave no address that places it and does not run it as a
 * gym, so it may be their home. Its pin leaves at 2 dp (about a kilometre)
 * whatever its boards: making a board private, or adding a second one, must
 * never sharpen it. A staff-run gym wants to be found and keeps its exact pin.
 */
function hasRoundedPin(gym: GymMapGymRow): boolean {
  return gym.personListed && !gym.runByGym && !hasPlaceableAddress(gym.address);
}

/**
 * `lg` when the gym's logo is a file this backend serves. An external URL is
 * left out: shipped in this file, it would have every visitor's device fetch a
 * third party's server.
 */
function logoField(gym: GymMapGymRow): Pick<GymSnapshotRow, 'lg'> {
  const logoPath = gymLogoPath(gym.logoUrl);
  return logoPath ? { lg: logoPath } : {};
}

function gymFlags(gym: GymMapGymRow, listedBoardCount: number, approximate: boolean): number {
  // The label keeps the narrower one-board rule; the rounding above does not depend on it.
  const homeWall = hasRoundedPin(gym) && listedBoardCount === 1;
  return (
    (gym.runByGym ? GymSnapshotFlag.RUN_BY_GYM : 0) |
    (homeWall ? GymSnapshotFlag.HOME_WALL : 0) |
    (approximate ? GymSnapshotFlag.APPROXIMATE : 0) |
    (gym.hasWebsite ? GymSnapshotFlag.HAS_WEBSITE : 0)
  );
}

/**
 * Build snapshot v1 from the rows `loadGymMapRows` read. Pure: the caller
 * passes the anonymous board visibility and the build time.
 *
 * The home-wall label counts every board an anonymous visitor may see listed at
 * the gym, spray and gated types included, so it describes the place rather
 * than this file's filters. The 2 dp rounding does not count boards at all.
 */
export function encodeGymMapSnapshot(input: {
  gyms: readonly GymMapGymRow[];
  boards: readonly GymMapBoardRow[];
  visibilityFlags: BoardVisibilityFlags;
  generatedAt: string;
}): GymSnapshotV1 {
  const boardsByGym = groupBoardsByGym(input.boards);

  // Rounded pins stay out of the count: a flag on a precise neighbour would
  // otherwise place the listing within about 11 m. They carry APPROXIMATE
  // themselves, since a 2 dp pin is approximate by construction.
  const gymsPerCell = new Map<string, number>();
  for (const gym of input.gyms) {
    if (!hasRoundedPin(gym)) {
      const cell = approximateCellKey(gym);
      gymsPerCell.set(cell, (gymsPerCell.get(cell) ?? 0) + 1);
    }
  }

  const finderBoardsByGym = new Map<number, GymMapBoardRow[]>();
  const presentTypes = new Set<string>();
  for (const [gymId, boards] of boardsByGym) {
    const finderBoards = boards.filter((board) => isFinderBoard(board, input.visibilityFlags));
    finderBoardsByGym.set(gymId, finderBoards);
    for (const board of finderBoards) {
      presentTypes.add(board.boardType);
    }
  }
  const boardTypes = FINDER_BOARD_TYPES.filter((boardType) => presentTypes.has(boardType));
  const typeIndexByName = new Map(boardTypes.map((boardType, typeIndex) => [boardType, typeIndex]));

  const rows = input.gyms.map((gym): GymSnapshotRow => {
    const flags = gymFlags(
      gym,
      boardsByGym.get(gym.id)?.length ?? 0,
      hasRoundedPin(gym) || (gymsPerCell.get(approximateCellKey(gym)) ?? 0) > 1,
    );
    // Rounded here, before it leaves the server, so this file never says which house it is.
    const decimals = hasRoundedPin(gym) ? 2 : 5;
    // The country check reads the point it ships, never the precise one.
    const point = {
      latitude: roundCoordinate(gym.latitude, decimals),
      longitude: roundCoordinate(gym.longitude, decimals),
    };
    return {
      slug: gym.slug,
      name: gym.name,
      lat: point.latitude,
      lng: point.longitude,
      cc: countryCodeFromAddress(gym.address, point),
      locality: localityFromAddress(gym.address),
      flags,
      // Only a logo this backend serves, and no key at all without one: most gyms have none.
      ...logoField(gym),
      boards: encodeGymBoards(finderBoardsByGym.get(gym.id) ?? [], typeIndexByName),
    };
  });

  return { v: GYM_SNAPSHOT_VERSION, generatedAt: input.generatedAt, boardTypes, gyms: rows };
}

/**
 * Decode the gym map snapshot (`snapshot-types.ts`) into the rows every finder
 * surface reads, and lay the signed-in climber's own gyms over it.
 *
 * Decoding is where the data-honesty rules (verdict §4.1) are enforced once:
 * a layout or size survives only on a confirmed setup (`src` k, a, o), and an
 * angle only on an Aurora crawl (`src` a). Nothing downstream has to remember.
 * A malformed row or board is dropped and counted, never guessed at.
 */
import type { GymListingState } from '@boardsesh/shared-schema';
import { gymLogoPath } from './gym-images';
import { buildGymNameIndex, type GymNameIndex } from './match-names';
import {
  AngleState,
  GymSnapshotFlag,
  decodeSnapshotBoard,
  hasGymFlag,
  isConfirmedSetup,
  isGymSnapshotV1,
  type AngleStateCode,
} from './snapshot-types';
import {
  GYM_COORDINATE_DECIMALS,
  HOME_WALL_COORDINATE_DECIMALS,
  compareText,
  LOCALITY_MAX_CHARS,
  distinctBoardTypes,
  hasPlaceableAddress,
  isFinderBoardType,
  localityFromAddress,
  presentText,
  roundCoordinate,
  spotKey,
  type FinderBoard,
  type FinderGym,
} from './finder-gym';

export interface DecodedGymSnapshot {
  generatedAt: string;
  /** West to east (by longitude, then slug): a flat array a viewport scan walks once. */
  gyms: FinderGym[];
  bySlug: ReadonlyMap<string, FinderGym>;
  /**
   * Rows dropped as malformed, and boards skipped: malformed, spray, or a type
   * this client does not know yet (snapshot v1 rules).
   */
  dropped: { rows: number; boards: number };
}

export type DecodeGymSnapshotResult =
  | { ok: true; snapshot: DecodedGymSnapshot }
  | { ok: false; reason: 'unreadable' | 'unsupported-version' };

function isWholeNumber(value: unknown, min = 0): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min;
}

const ANGLE_STATES: Readonly<Record<AngleStateCode, FinderBoard['angleState']>> = {
  [AngleState.UNKNOWN]: null,
  [AngleState.ADJUSTABLE]: 'adjustable',
  [AngleState.FIXED]: 'fixed',
};

/**
 * One board tuple, read by the seed's v1 tolerance rules (`decodeSnapshotBoard`):
 * extra entries ignored, an unknown `src` reads as `d`, an unknown angle state
 * as unknown, and a board of a type this client does not list is skipped.
 */
function decodeBoard(entry: unknown, boardTypes: readonly unknown[]): FinderBoard | null {
  const board = decodeSnapshotBoard(entry, boardTypes, isFinderBoardType);
  if (!board) {
    return null;
  }
  const confirmed = isConfirmedSetup(board.src);
  return {
    boardType: board.boardType,
    src: board.src,
    confirmed,
    layoutId: confirmed && board.layoutId > 0 ? board.layoutId : null,
    sizeId: confirmed && board.sizeId > 0 ? board.sizeId : null,
    angleState: ANGLE_STATES[board.angleState],
    fixedAngle: board.angleState === AngleState.FIXED ? (board.angle ?? null) : null,
  };
}

function decodeRow(row: unknown, boardTypes: readonly unknown[], dropped: { boards: number }): FinderGym | null {
  if (typeof row !== 'object' || row === null) {
    return null;
  }
  const fields = row as Record<string, unknown>;
  const slug = presentText(fields.slug);
  const name = presentText(fields.name);
  const { lat, lng } = fields;
  if (!slug || !name || typeof lat !== 'number' || typeof lng !== 'number') {
    return null;
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  const flags = isWholeNumber(fields.flags) ? fields.flags : 0;
  const countryCode = presentText(fields.cc);
  const boards: FinderBoard[] = [];
  for (const entry of Array.isArray(fields.boards) ? fields.boards : []) {
    const board = decodeBoard(entry, boardTypes);
    if (board) {
      boards.push(board);
    } else {
      dropped.boards += 1;
    }
  }
  return {
    slug,
    name,
    lat,
    lng,
    countryCode: countryCode && /^[a-z]{2}$/i.test(countryCode) ? countryCode.toUpperCase() : null,
    locality: presentText(fields.locality)?.slice(0, LOCALITY_MAX_CHARS) ?? null,
    runByGym: hasGymFlag(flags, GymSnapshotFlag.RUN_BY_GYM),
    homeWall: hasGymFlag(flags, GymSnapshotFlag.HOME_WALL),
    approximate: hasGymFlag(flags, GymSnapshotFlag.APPROXIMATE),
    hasWebsite: hasGymFlag(flags, GymSnapshotFlag.HAS_WEBSITE),
    logoPath: gymLogoPath(fields.lg),
    boards,
    boardTypes: distinctBoardTypes(boards),
    origin: 'snapshot',
  };
}

function westToEast(left: FinderGym, right: FinderGym): number {
  return left.lng - right.lng || compareText(left.slug, right.slug);
}

function indexed(generatedAt: string, gyms: FinderGym[], dropped: DecodedGymSnapshot['dropped']): DecodedGymSnapshot {
  gyms.sort(westToEast);
  return { generatedAt, gyms, bySlug: new Map(gyms.map((gym) => [gym.slug, gym])), dropped };
}

const nameIndexes = new WeakMap<DecodedGymSnapshot, GymNameIndex<FinderGym>>();

/**
 * The gym name index for `rankSearchSuggestions`, built on the first call and
 * kept for as long as the snapshot is. Normalising 3,000 names is a large part
 * of a decode, so it waits until search is used: call this when the search
 * field takes focus. A merged snapshot (`mergeOwnGyms`) gets its own index.
 */
export function snapshotNameIndex(snapshot: DecodedGymSnapshot): GymNameIndex<FinderGym> {
  let index = nameIndexes.get(snapshot);
  if (!index) {
    index = buildGymNameIndex(snapshot.gyms);
    nameIndexes.set(snapshot, index);
  }
  return index;
}

/**
 * Validate a v1 snapshot (parsed JSON or the raw text) and build typed rows.
 * Unknown keys and flag bits are ignored. A board of a type this client does not
 * list (spray, or a brand added after it shipped) is skipped and the gym kept.
 */
export function decodeGymSnapshot(json: unknown): DecodeGymSnapshotResult {
  let value = json;
  if (typeof json === 'string') {
    try {
      value = JSON.parse(json);
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
  }
  if (typeof value !== 'object' || value === null) {
    return { ok: false, reason: 'unreadable' };
  }
  if (!isGymSnapshotV1(value)) {
    return { ok: false, reason: 'v' in value ? 'unsupported-version' : 'unreadable' };
  }
  const boardTypes: readonly unknown[] = value.boardTypes;
  const dropped = { rows: 0, boards: 0 };
  const seen = new Set<string>();
  const gyms: FinderGym[] = [];
  for (const row of value.gyms) {
    const gym = decodeRow(row, boardTypes, dropped);
    if (!gym || seen.has(gym.slug)) {
      dropped.rows += 1;
      continue;
    }
    seen.add(gym.slug);
    gyms.push(gym);
  }
  return { ok: true, snapshot: indexed(value.generatedAt, gyms, dropped) };
}

/** The fields of `GET_MY_GYMS` the merge reads. */
export interface OwnGym {
  slug?: string | null;
  name: string;
  latitude?: number | null;
  longitude?: number | null;
  address?: string | null;
  website?: string | null;
  /** As stored (`gyms.logo_url`); missing when the query did not ask. Only a `/static/gym-logos/` path is shown. */
  logoUrl?: string | null;
  isPublic: boolean;
  isListed?: boolean;
  listingState?: GymListingState | null;
  /** Boards you can see at the gym; null or missing when the query did not ask. */
  boardCount?: number | null;
  boardTypes: string[];
}

function mergedBoards(existing: FinderGym | undefined, boardTypes: readonly string[]): FinderBoard[] {
  const wanted = boardTypes.filter(isFinderBoardType);
  const kept = (existing?.boards ?? []).filter((board) => wanted.includes(board.boardType));
  const added = wanted
    .filter((boardType) => !kept.some((board) => board.boardType === boardType))
    .map<FinderBoard>((boardType) => ({
      boardType,
      src: null,
      confirmed: false,
      layoutId: null,
      sizeId: null,
      angleState: null,
      fixedAngle: null,
    }));
  return [...kept, ...added];
}

interface OwnPin {
  slug: string;
  lat: number;
  lng: number;
}

/** Where an own gym goes on the public map, or null when it is not on it (private, unlisted, unpinned). */
function ownPin(own: OwnGym): OwnPin | null {
  const slug = presentText(own.slug);
  const { latitude, longitude } = own;
  if (!slug || !own.isPublic || own.isListed === false) {
    return null;
  }
  if (typeof latitude !== 'number' || typeof longitude !== 'number') {
    return null;
  }
  return Number.isFinite(latitude) && Number.isFinite(longitude) ? { slug, lat: latitude, lng: longitude } : null;
}

/**
 * A snapshot row whose pin the backend left at 2 dp. The file says so only
 * through HOME_WALL (one board) or APPROXIMATE on a pin that sits on the 2 dp
 * grid; a 5 dp pin lands there by chance about once in a million.
 */
function isRoundedRow(gym: FinderGym): boolean {
  const onTwoDecimalGrid =
    roundCoordinate(gym.lat, HOME_WALL_COORDINATE_DECIMALS) === gym.lat &&
    roundCoordinate(gym.lng, HOME_WALL_COORDINATE_DECIMALS) === gym.lng;
  return gym.homeWall || (gym.approximate && onTwoDecimalGrid);
}

interface PinRule {
  /** Shipped at 2 dp: approximate by construction, and never counted in a shared spot. */
  rounded: boolean;
  homeWall: boolean;
  /** Approximate before the shared-spot pass. */
  approximate: boolean;
}

/**
 * The snapshot encoder's pin rule on your current details, so a gym you just
 * gave an address or a second board, or claimed, reads as the next snapshot
 * will. A person listed it, does not run it as a gym and gave no address that
 * places it: 2 dp, and with exactly one board the home-wall label. Without a
 * listing state (an older query) the snapshot row's flags stand. `boardCount`
 * counts your private boards too, so the label can differ from the public
 * file's; the rounding never depends on it.
 */
function ownPinRule(own: OwnGym, existing: FinderGym | undefined): PinRule {
  if (!own.listingState) {
    return {
      rounded: existing ? isRoundedRow(existing) : false,
      homeWall: existing?.homeWall ?? false,
      approximate: existing?.approximate ?? false,
    };
  }
  const rounded = own.listingState === 'CLIMBER_LISTED' && !hasPlaceableAddress(own.address);
  const oneBoard = Number.isInteger(own.boardCount) ? own.boardCount === 1 : (existing?.homeWall ?? false);
  return { rounded, homeWall: rounded && oneBoard, approximate: rounded };
}

interface MergedOwnGym {
  gym: FinderGym;
  rounded: boolean;
  /** The 4 dp spot of the precise pin, as the encoder counts it. */
  spot: string;
}

function mergedGym(own: OwnGym, pin: OwnPin, existing: FinderGym | undefined): MergedOwnGym {
  const boards = mergedBoards(existing, own.boardTypes);
  const rule = ownPinRule(own, existing);
  const decimals = rule.rounded ? HOME_WALL_COORDINATE_DECIMALS : GYM_COORDINATE_DECIMALS;
  const gym: FinderGym = {
    slug: pin.slug,
    name: own.name.trim() || existing?.name || pin.slug,
    lat: roundCoordinate(pin.lat, decimals),
    lng: roundCoordinate(pin.lng, decimals),
    countryCode: existing?.countryCode ?? null,
    locality: localityFromAddress(own.address) ?? existing?.locality ?? null,
    runByGym: own.listingState ? own.listingState === 'RUN_BY_GYM' : (existing?.runByGym ?? false),
    homeWall: rule.homeWall,
    approximate: rule.approximate,
    hasWebsite: own.website !== undefined ? Boolean(presentText(own.website)) : (existing?.hasWebsite ?? false),
    // A logo you just uploaded or removed shows at once; an external one is dropped, as the encoder drops it.
    logoPath: own.logoUrl !== undefined ? gymLogoPath(own.logoUrl) : (existing?.logoPath ?? null),
    boards,
    boardTypes: distinctBoardTypes(boards),
    origin: 'mine',
  };
  return { gym, rounded: rule.rounded, spot: spotKey(pin.lat, pin.lng) };
}

function withApproximate(gym: FinderGym): FinderGym {
  return gym.approximate ? gym : { ...gym, approximate: true };
}

/**
 * Lay the climber's own gyms (`GET_MY_GYMS`) over the snapshot, which can be up
 * to 15 minutes old: a gym you just created, renamed, moved or gave a board
 * shows at once. A gym you made private or unlisted, or took off the map,
 * leaves, because the finder lists what everyone can see. With no own gyms the
 * snapshot comes back as the same object, so memoised views keep their rows.
 *
 * Shared spots are counted over the merged set as the encoder counts them:
 * gyms not left at 2 dp, per 4 dp spot. An own gym is approximate when rounded
 * or when its spot holds another such gym (two of yours included); a snapshot
 * row turns approximate when one of yours lands on its spot, and never loses a
 * flag the backend set.
 */
export function mergeOwnGyms(snapshot: DecodedGymSnapshot, myGyms: readonly OwnGym[]): DecodedGymSnapshot {
  const ownSlugs = new Set(myGyms.map((own) => presentText(own.slug)).filter((slug): slug is string => slug !== null));
  if (ownSlugs.size === 0) {
    return snapshot;
  }
  const kept = snapshot.gyms.filter((gym) => !ownSlugs.has(gym.slug));
  const mine: MergedOwnGym[] = [];
  const merged = new Set<string>();
  for (const own of myGyms) {
    const pin = ownPin(own);
    if (pin && !merged.has(pin.slug)) {
      merged.add(pin.slug);
      mine.push(mergedGym(own, pin, snapshot.bySlug.get(pin.slug)));
    }
  }
  const preciseGymsPerSpot = new Map<string, number>();
  const countSpot = (spot: string) => preciseGymsPerSpot.set(spot, (preciseGymsPerSpot.get(spot) ?? 0) + 1);
  for (const gym of kept) {
    if (!isRoundedRow(gym)) {
      countSpot(spotKey(gym.lat, gym.lng));
    }
  }
  const spotsWithPreciseOwnGym = new Set<string>();
  for (const { rounded, spot } of mine) {
    if (!rounded) {
      countSpot(spot);
      spotsWithPreciseOwnGym.add(spot);
    }
  }
  const gyms = kept.map((gym) => (spotsWithPreciseOwnGym.has(spotKey(gym.lat, gym.lng)) ? withApproximate(gym) : gym));
  for (const { gym, rounded, spot } of mine) {
    const sharesSpot = !rounded && (preciseGymsPerSpot.get(spot) ?? 0) > 1;
    gyms.push(sharesSpot ? withApproximate(gym) : gym);
  }
  return indexed(snapshot.generatedAt, gyms, snapshot.dropped);
}

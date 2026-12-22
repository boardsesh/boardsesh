/**
 * The row and the place card, identical on web and app (verdict §3). Both models
 * hold copy refs and plain text, never English: each client renders them with
 * `renderCopy` / `renderSegments` and its own catalog.
 *
 * Row:   (KT)  EustonWall Climbing Centre                    2.3 km
 *             Kilter Original 12×12
 *             Tension · setup not confirmed
 *             Regents Place, London · Run by the gym
 *
 * Card:  name, "2.3 km · Regents Place, London", who runs the listing, each board
 *        with where its setup came from, Directions (not for an approximate pin),
 *        the website when there is one, and "Run this gym? Claim it".
 *
 * The badge on both is the gym's logo when it has one (`logoUrl`), else the
 * board letters (verdict §10.2). Map pins always keep the letters.
 */
import { isCatalogueBoardType } from '@boardsesh/board-constants';
import type { GymListingState } from '@boardsesh/shared-schema';
import type { MapPinFamily } from '@boardsesh/velvet-tokens';
import { formatBoardLine, formatBoardLines, pinFamily, pinLetters, type BoardLine } from './board-lines';
import { GYM_FINDER_COPY, copy, distanceCopy, type CopyRef, type CopySegment } from './copy-keys';
import { formatDistance, haversineMeters, type DistanceUnits, type LatLng } from './distance';
import { usableFixedAngle, type FinderBoard, type FinderGym } from './finder-gym';
import { finderLogoUrl, gymLogoPath } from './gym-images';
import type { BoardSetupSource, BoardSetupSourceCode } from './snapshot-types';

export * from './board-lines';

/** Where distances are measured from and how they are written. */
export interface DistanceContext {
  /** Your location, else the searched place; null hides distances. */
  origin: LatLng | null;
  units: DistanceUnits;
  locale: string;
}

/** What a row or card reads besides the gym: distances, and where gym logos are served from. */
export interface GymModelContext extends DistanceContext {
  /** The backend HTTP origin (`https://ws.boardsesh.com`) logos resolve against; null shows no logos. */
  backendOrigin: string | null;
}

export interface GymRowModel {
  key: string;
  name: string;
  /** The gym's logo, absolute; null shows the board-letters badge, as does a logo that fails to load. */
  logoUrl: string | null;
  letters: string;
  family: MapPinFamily;
  distance: CopyRef | null;
  distanceMeters: number | null;
  boardLines: BoardLine[];
  moreBoards: CopyRef | null;
  /** "Regents Place, London · Run by the gym", or "Home wall"; empty when there is nothing true to say. */
  footer: CopySegment[];
}

function distanceOf(gym: FinderGym, context: DistanceContext): { meters: number | null; copy: CopyRef | null } {
  if (!context.origin) {
    return { meters: null, copy: null };
  }
  const meters = haversineMeters(context.origin, gym);
  const formatted = formatDistance(meters, context.units, context.locale, { approximate: gym.approximate });
  return { meters, copy: formatted ? distanceCopy(formatted) : null };
}

export function deriveGymRowModel(gym: FinderGym, context: GymModelContext): GymRowModel {
  const distance = distanceOf(gym, context);
  const { lines, more } = formatBoardLines(gym.boards);
  const footer: CopySegment[] = [];
  if (gym.homeWall) {
    footer.push(copy(GYM_FINDER_COPY.row.homeWall));
  } else {
    if (gym.locality) {
      footer.push({ text: gym.locality });
    }
    if (gym.runByGym) {
      footer.push(copy(GYM_FINDER_COPY.row.runByGym));
    }
  }
  return {
    key: gym.slug,
    name: gym.name,
    logoUrl: finderLogoUrl(gym.logoPath, context.backendOrigin),
    letters: pinLetters(gym.boardTypes),
    family: pinFamily(gym.boardTypes),
    distance: distance.copy,
    distanceMeters: distance.meters,
    boardLines: lines,
    moreBoards: more,
    footer,
  };
}

/** A board from `gymBoards`, with `setupSource` from `GYM_BOARD_SETUPS` when the backend answered it. */
export interface CardBoardInput {
  uuid: string;
  boardType: string;
  layoutId: number;
  sizeId: number;
  angle: number;
  isAngleAdjustable: boolean;
  setupSource?: BoardSetupSource | null;
}

/** What `GET_GYM_BY_SLUG` adds to the snapshot row. */
export interface GymCardDetail {
  listingState?: GymListingState | null;
  website?: string | null;
  canClaim?: boolean | null;
  /**
   * The gym's logo as stored, newer than the snapshot's: a replaced logo's old
   * file is deleted, so the snapshot path can 404 until the snapshot refreshes.
   * Null clears it; missing keeps the snapshot's.
   */
  logoUrl?: string | null;
}

/** The card's board list: fetched, still loading, or out of reach (falls back to the snapshot's boards). */
export type CardBoardsStatus = 'loading' | 'ready' | 'offline' | 'error';

export interface CardBoardModel {
  key: string;
  /** Set when the board came from `gymBoards`: the app's [Use] activates it. */
  boardUuid: string | null;
  line: BoardLine;
  /** "From the gym's public board listing", "Set up on Boardsesh" or "Setup not confirmed". */
  provenance: CopyRef;
}

export interface GymCardModel {
  key: string;
  name: string;
  /** The gym's logo, absolute; null shows the board-letters badge, as does a logo that fails to load. */
  logoUrl: string | null;
  letters: string;
  family: MapPinFamily;
  /** "2.3 km · Regents Place, London". */
  subtitle: CopySegment[];
  /** "Run by the gym", "Added by a climber" or "Not claimed yet"; null until known. */
  listing: CopyRef | null;
  boardsHeading: CopyRef;
  boards: CardBoardModel[];
  /** "Board list needs a connection" while offline. */
  boardsNotice: CopyRef | null;
  /** Where Directions points; null for an approximate pin, which shows `approximateNotice` instead. */
  directionsTo: LatLng | null;
  approximateNotice: CopyRef | null;
  website: { url: string; label: string } | null;
  claim: CopyRef | null;
}

const SOURCE_CODES: Readonly<Record<BoardSetupSource, BoardSetupSourceCode>> = {
  KILTER_IMPORT: 'k',
  AURORA_CRAWL: 'a',
  OWNER: 'o',
  DEFAULT: 'd',
  MOONBOARD_SYNC: 'm',
};

function crawlAngleState(board: CardBoardInput, crawled: boolean): FinderBoard['angleState'] {
  if (!crawled) {
    return null;
  }
  return board.isAngleAdjustable ? 'adjustable' : 'fixed';
}

/** A fetched board in the finder's terms. No `setupSource` (an older backend) reads as not confirmed. */
export function finderBoardFromCard(board: CardBoardInput): FinderBoard {
  const src = board.setupSource ? SOURCE_CODES[board.setupSource] : null;
  const confirmed = src === 'k' || src === 'a' || src === 'o';
  const crawled = src === 'a';
  return {
    boardType: board.boardType,
    src,
    confirmed,
    layoutId: confirmed && board.layoutId > 0 ? board.layoutId : null,
    sizeId: confirmed && board.sizeId > 0 ? board.sizeId : null,
    angleState: crawlAngleState(board, crawled),
    fixedAngle: crawled && !board.isAngleAdjustable ? usableFixedAngle(board.angle) : null,
  };
}

/** On the card the provenance line says "Setup not confirmed", so an unconfirmed board's own line is the brand alone. */
function cardLine(board: FinderBoard): BoardLine {
  const line = formatBoardLine(board);
  return board.confirmed ? line : { ...line, qualifiers: [] };
}

function provenance(board: FinderBoard): CopyRef {
  if (board.src === 'k' || board.src === 'a') {
    return copy(GYM_FINDER_COPY.card.sourceListing);
  }
  return copy(board.src === 'o' ? GYM_FINDER_COPY.card.sourceOwner : GYM_FINDER_COPY.card.sourceNotConfirmed);
}

const LISTING_COPY: Readonly<Record<GymListingState, CopyRef>> = {
  RUN_BY_GYM: copy(GYM_FINDER_COPY.card.runByGym),
  CLIMBER_LISTED: copy(GYM_FINDER_COPY.card.climberListed),
  UNCLAIMED: copy(GYM_FINDER_COPY.card.unclaimed),
};

/** An http(s) website and the host to print ("eustonwall.co.uk"), or null. No `URL`: Hermes' is partial. */
export function websiteLink(website: string | null | undefined): { url: string; label: string } | null {
  const trimmed = website?.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return null;
  }
  const hasHttpScheme = /^https?:\/\//i.test(trimmed);
  if (!hasHttpScheme && /^[a-z][a-z\d+.-]*:/i.test(trimmed)) {
    // Another scheme (javascript:, mailto:) is not a website.
    return null;
  }
  const url = hasHttpScheme ? trimmed : `https://${trimmed}`;
  const host = url
    .replace(/^https?:\/\//i, '')
    .split(/[/?#]/)[0]
    .replace(/^www\./i, '');
  return host.includes('.') ? { url, label: host.toLowerCase() } : null;
}

export interface GymCardInput {
  gym: FinderGym;
  context: GymModelContext;
  detail?: GymCardDetail | null;
  boards?: readonly CardBoardInput[] | null;
  boardsStatus: CardBoardsStatus;
}

export function deriveGymCardModel({ gym, context, detail, boards, boardsStatus }: GymCardInput): GymCardModel {
  const distance = distanceOf(gym, context);
  const fetched =
    boardsStatus === 'ready' && boards ? boards.filter((board) => isCatalogueBoardType(board.boardType)) : null;
  const cardBoards: CardBoardModel[] = fetched
    ? fetched.map((board) => {
        const finderBoard = finderBoardFromCard(board);
        return {
          key: board.uuid,
          boardUuid: board.uuid,
          line: cardLine(finderBoard),
          provenance: provenance(finderBoard),
        };
      })
    : gym.boards.map((board, index) => ({
        key: `${gym.slug}:${index}`,
        boardUuid: null,
        line: cardLine(board),
        provenance: provenance(board),
      }));
  const listingState = detail?.listingState ?? (gym.runByGym ? 'RUN_BY_GYM' : null);
  const logoPath = detail?.logoUrl !== undefined ? gymLogoPath(detail.logoUrl) : gym.logoPath;
  return {
    key: gym.slug,
    name: gym.name,
    logoUrl: finderLogoUrl(logoPath, context.backendOrigin),
    letters: pinLetters(gym.boardTypes),
    family: pinFamily(gym.boardTypes),
    subtitle: [...(distance.copy ? [distance.copy] : []), ...(gym.locality ? [{ text: gym.locality }] : [])],
    // `?? null`: a listing state added after this client shipped reads as unknown.
    listing: listingState ? (LISTING_COPY[listingState] ?? null) : null,
    boardsHeading: copy(GYM_FINDER_COPY.card.boards, { count: cardBoards.length }),
    boards: cardBoards,
    boardsNotice: boardsStatus === 'offline' ? copy(GYM_FINDER_COPY.card.boardsNeedConnection) : null,
    directionsTo: gym.approximate ? null : { lat: gym.lat, lng: gym.lng },
    approximateNotice: gym.approximate ? copy(GYM_FINDER_COPY.card.approximate) : null,
    website: websiteLink(detail?.website),
    claim: detail?.canClaim ? copy(GYM_FINDER_COPY.card.claim) : null,
  };
}

/** Directions to a gym: Apple Maps on iOS, the `geo:` intent on Android, Google Maps on the web. */
export function directionsUrl(platform: 'ios' | 'android' | 'web', to: LatLng, label?: string): string {
  const coordinates = `${to.lat},${to.lng}`;
  if (platform === 'ios') {
    return `maps://?daddr=${coordinates}`;
  }
  if (platform === 'android') {
    return `geo:${coordinates}?q=${coordinates}${label ? `(${encodeURIComponent(label)})` : ''}`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${coordinates}`;
}

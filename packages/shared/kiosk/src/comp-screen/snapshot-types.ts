/**
 * The live comp snapshot a board's screens render (epic #8916, contracts.md
 * "Live snapshot"). Slice 3 publishes it through `boardComp(boardUuid)`, one
 * full snapshot per event; the kiosk TV, the iPad wall display and the phone
 * page read it. Field names follow the GraphQL convention of slice 2: an
 * object's own id is `uuid`, a reference is `<thing>Uuid`. The folded state
 * keeps `@boardsesh/comp-scoring`'s field names with every database id
 * replaced by a uuid (`entrantId` → `entrantUuid`, `outRungId` → `outRungUuid`).
 */
import type {
  CategoryFormat,
  CategoryStatus,
  CompStatus,
  EntrantRegistrationStatus,
  EntrantStatus,
  OutReason,
  RungState,
} from '@boardsesh/comp-scoring';

/** A podium inside a category. Its entrants start at `startRungPosition`. */
export interface CompPublicDivision {
  uuid: string;
  name: string;
  /** A rung position, from 1. */
  startRungPosition: number;
  /** Order inside the category, from 1. */
  position: number;
}

/** A rung everyone may see: live now or already climbed. Rungs still to come are never sent. */
export interface CompPublicRung {
  uuid: string;
  position: number;
  climbUuid: string;
  mirrored: boolean;
  gradeLabel: string | null;
  state: RungState;
  climbName: string | null;
  /** Encoded holds from the catalogue. Null when the climb is gone from it. */
  frames: string | null;
}

/** An entrant as everyone sees them. */
export interface CompPublicEntrant {
  uuid: string;
  divisionUuid: string;
  /** Null unless the climber agreed to show it: screens show "Climber {runningOrder}". */
  screenName: string | null;
  runningOrder: number;
  status: EntrantRegistrationStatus;
}

export interface CompPublicCategory {
  uuid: string;
  name: string;
  angle: number;
  lives: number;
  format: CategoryFormat;
  status: CategoryStatus;
  /** Order inside the comp, from 1. */
  position: number;
  /** ISO 8601. */
  plannedStartAt: string | null;
  divisions: CompPublicDivision[];
  /** Only rungs that are live or done, by position. */
  revealedRungs: CompPublicRung[];
  /** By running order. */
  entrants: CompPublicEntrant[];
}

/** The public `Comp` shape (slice 2, `public-view.ts`). Drafts are never shown. */
export interface CompPublic {
  uuid: string;
  gymUuid: string;
  boardUuid: string;
  boardName: string;
  name: string;
  description: string | null;
  registrationUrl: string | null;
  /** ISO 8601. When doors open. */
  startsAt: string | null;
  status: CompStatus;
  categories: CompPublicCategory[];
}

/** Derived on the server: any category `live` → live; `paused` → break. */
export type CompLivePhase = 'upcoming' | 'live' | 'break' | 'between_categories' | 'finished';

export interface CompLiveRung {
  rungUuid: string;
  position: number;
  /** Entrants still climbing this rung. */
  inCount: number;
  /** Entrants who have topped this rung. */
  throughCount: number;
  /** Nobody is left climbing it. */
  complete: boolean;
  /** A later position that is not skipped exists. */
  hasNextRung: boolean;
}

export interface CompLiveEntrant {
  entrantUuid: string;
  status: EntrantStatus;
  livesLeft: number;
  outRungUuid: string | null;
  outReason: OutReason | null;
  goesOnLiveRung: number;
  highestToppedPosition: number | null;
}

export interface CompLiveStandingRow {
  entrantUuid: string;
  /** Competition ranking (1, 2, =3, =3, 5). Null for no-shows. */
  place: number | null;
  /** True when another entrant has the same place ("=5th"). */
  sharedPlace: boolean;
  status: EntrantStatus;
  highestToppedPosition: number | null;
  goesOnToppedRungs: number;
}

export interface CompLiveDivisionStandings {
  divisionUuid: string;
  /** Best first; no-shows last. */
  rows: CompLiveStandingRow[];
}

/** One category's folded state, ids replaced by uuids. */
export interface CompLiveCategory {
  categoryUuid: string;
  liveRung: CompLiveRung | null;
  /** Entrant on the mat. */
  upNow: string | null;
  /** The next two in rotation. */
  upNext: string[];
  entrants: CompLiveEntrant[];
  standings: CompLiveDivisionStandings[];
  /** ISO 8601. Actual start once started, else the estimate. */
  estimatedStartAt: string | null;
}

export type CompCallKind = 'sent' | 'life_lost' | 'out' | 'through_all' | 'winner';

/** The most recent counted go, so every screen shows the same call. */
export interface CompLastCall {
  kind: CompCallKind;
  entrantUuid: string;
  rungUuid: string;
  /** ISO 8601, server clock. */
  at: string;
}

export interface CompLiveSnapshot {
  comp: CompPublic;
  phase: CompLivePhase;
  liveCategoryUuid: string | null;
  revision: number;
  lastSeq: number | null;
  /** ISO 8601. The server's clock when this snapshot was sent. */
  serverTime: string;
  categories: CompLiveCategory[];
  lastCall: CompLastCall | null;
}

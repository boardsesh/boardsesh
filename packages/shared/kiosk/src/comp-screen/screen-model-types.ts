/**
 * What a comp TV screen shows, one variant per wall-display state (A–G in
 * the gym-comps design). Built by `buildCompScreenModel` from a live
 * snapshot; the web components only render it. Times are ISO strings so the
 * view formats them in the screen's own locale and time zone.
 */
import type { CategoryStatus } from '@boardsesh/comp-scoring';

/** How long a call stays in the call band, measured from its `at` on the server clock. */
export const COMP_CALL_VISIBLE_MS = 6_000;

/** Name sizes in vh, largest first. The field takes the largest that fits. */
export const COMP_NAME_SIZES_VH = [10, 8, 6, 5, 4] as const;
export type CompNameSizeVh = (typeof COMP_NAME_SIZES_VH)[number];

export interface CompEntrantLabel {
  entrantUuid: string;
  /** Null when the climber did not agree to show a name: the view shows "Climber {runningOrder}". */
  screenName: string | null;
  runningOrder: number;
}

/** Drawn as `left` filled discs and `total - left` hollow rings. */
export interface CompLives {
  left: number;
  total: number;
}

export interface CompHeading {
  compName: string;
  boardName: string;
}

export interface CompCategoryHeading {
  categoryUuid: string;
  name: string;
  angle: number;
  lives: number;
}

export interface CompScheduleRow {
  categoryUuid: string;
  name: string;
  angle: number;
  status: CategoryStatus;
  /** ISO 8601: the snapshot's estimate, else the planned start. */
  startAt: string | null;
  /** Entrants on the roster, no-shows left out. */
  entrantCount: number;
  checkedInCount: number;
}

export interface CompClimbView {
  rungUuid: string;
  /** Climb number in the ladder, from 1. */
  position: number;
  gradeLabel: string | null;
  climbName: string | null;
  /** Empty when the climb is gone from the catalogue: the view draws the bare board. */
  frames: string;
  mirrored: boolean;
}

export interface CompFieldRow {
  entrant: CompEntrantLabel;
  lives: CompLives;
  /** On the mat now. */
  onMat: boolean;
  /** Topped the live climb. */
  through: boolean;
}

export interface CompOutRow {
  entrant: CompEntrantLabel;
  place: number | null;
  sharedPlace: boolean;
  /** Grade of the highest climb topped; null when none was topped. */
  gradeReached: string | null;
  /** The OUT call for this climber is showing: the row plays its entrance once. */
  justOut: boolean;
}

export interface CompFieldColumn {
  divisionUuid: string;
  divisionName: string;
  /** Climbers still in the running on this climb (in or through). */
  stillInCount: number;
  /** By running order; the climber on the mat and the next two are never hidden. */
  rows: CompFieldRow[];
  hiddenRowCount: number;
  /** Newest out first (best place first). */
  out: CompOutRow[];
  hiddenOutCount: number;
  /** Set while the whole division waits for its first climb: "Joins at climb {n}". */
  joinsAtClimb: number | null;
}

/**
 * `columns`: one column per division. `final`: four or fewer climbers started
 * this climb, so every name goes in one wide column at crowd size.
 */
export interface CompField {
  layout: 'columns' | 'final';
  nameSizeVh: CompNameSizeVh;
  columns: CompFieldColumn[];
}

export interface CompUpNow {
  entrant: CompEntrantLabel;
  lives: CompLives;
  /** 1 for their first go on this climb. */
  attempt: number;
  /** Up to two names: NEXT then THEN. */
  next: CompEntrantLabel[];
}

interface CompCallBase {
  /** Changes with every new call; the view keys its entrance animation on it. */
  key: string;
  entrant: CompEntrantLabel;
  /** Epoch ms on the server clock when the call leaves the band. */
  expiresAt: number;
}

export type CompCall =
  | (CompCallBase & { kind: 'sent'; lives: CompLives; nextClimbNumber: number | null })
  | (CompCallBase & { kind: 'through_all'; gradeLabel: string | null })
  | (CompCallBase & { kind: 'life_lost'; lives: CompLives })
  | (CompCallBase & { kind: 'out'; place: number | null; sharedPlace: boolean; gradeReached: string | null })
  | (CompCallBase & { kind: 'winner'; divisionName: string | null; gradeReached: string | null });

export interface CompPodiumPlace {
  entrant: CompEntrantLabel;
  place: number;
  sharedPlace: boolean;
  gradeReached: string | null;
}

export interface CompPodium {
  divisionUuid: string;
  divisionName: string;
  /** Up to three, best first. */
  top: CompPodiumPlace[];
  /** The next three after the podium. */
  rest: CompPodiumPlace[];
}

export interface CompNextCategory {
  name: string;
  angle: number;
  startAt: string | null;
}

export interface CompDivisionStart {
  divisionUuid: string;
  name: string;
  startClimb: number;
}

export type CompScreenModel =
  | { kind: 'lead_up'; heading: CompHeading; doorsAt: string | null; schedule: CompScheduleRow[] }
  | {
      kind: 'doors_open';
      heading: CompHeading;
      doorsAt: string | null;
      schedule: CompScheduleRow[];
      nextCategory: CompNextCategory | null;
      call: CompCall | null;
    }
  | {
      kind: 'category_starting';
      heading: CompHeading;
      category: CompCategoryHeading;
      divisions: CompDivisionStart[];
      /** Everyone climbing, by running order. */
      runningOrder: CompEntrantLabel[];
      hiddenRunningOrderCount: number;
      firstUp: CompEntrantLabel | null;
      call: CompCall | null;
    }
  | {
      kind: 'climb_live';
      heading: CompHeading;
      category: CompCategoryHeading;
      climb: CompClimbView;
      /** False between climbs: the last climb stays up until the host lights the next. */
      climbIsLive: boolean;
      field: CompField;
      upNow: CompUpNow | null;
      call: CompCall | null;
    }
  | {
      kind: 'break';
      heading: CompHeading;
      category: CompCategoryHeading;
      /** The climb the category comes back to. */
      resumeClimbNumber: number | null;
      field: CompField;
      call: CompCall | null;
    }
  | {
      kind: 'category_finished';
      heading: CompHeading;
      category: CompCategoryHeading;
      podiums: CompPodium[];
      nextCategory: CompNextCategory | null;
      call: CompCall | null;
    }
  | {
      kind: 'comp_finished';
      heading: CompHeading;
      /** Last category first, as the night ran. */
      results: { category: CompCategoryHeading; podiums: CompPodium[] }[];
      call: CompCall | null;
    };

export type CompScreenKind = CompScreenModel['kind'];

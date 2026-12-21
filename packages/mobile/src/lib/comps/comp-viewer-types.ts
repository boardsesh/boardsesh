import type {
  CompCallKind,
  CompCategoryStatus,
  CompLivePhase,
  CompLiveEntrantStatus,
} from '@boardsesh/graphql/operations';

// What the climber's comp screens draw (epic #8916, slice 7): the Comp screen
// for competitors and spectators, the Comp sheet behind the wall button and the
// iPad wall display. Built by `buildCompViewerModel` from the public snapshot
// only; the views render it and nothing else.

/** A name as the server sent it: null without consent, and the view shows "Climber {runningOrder}". */
export type CompEntrantName = {
  entrantUuid: string;
  screenName: string | null;
  runningOrder: number;
};

/** Drawn as `left` filled discs and `total - left` hollow rings: a shape, never colour alone. */
export type CompLives = { left: number; total: number };

export type CompViewerCategory = {
  categoryUuid: string;
  name: string;
  angle: number;
  lives: number;
  status: CompCategoryStatus;
  /** ISO 8601: the actual start once started, else the server's estimate, else the planned start. */
  startAt: string | null;
};

/** The climb on the wall. One climb, drawn with nothing over it. */
export type CompViewerClimb = {
  rungUuid: string;
  /** Climb number on the ladder, from 1. */
  position: number;
  gradeLabel: string | null;
  climbName: string | null;
  climbUuid: string;
  /** Empty when the climb left the catalogue: the view draws the bare board. */
  frames: string;
  mirrored: boolean;
};

export type CompViewerRow = {
  entrant: CompEntrantName;
  lives: CompLives;
  status: CompLiveEntrantStatus;
  /** Competition ranking (1, 2, =3); null for a no-show or before the fold has one. */
  place: number | null;
  sharedPlace: boolean;
  /** Highest climb topped, and its grade when that climb has been shown to everyone. */
  climbReached: number | null;
  gradeReached: string | null;
  /** On the mat now. */
  onMat: boolean;
  /** One of the viewer's own entries. */
  isViewer: boolean;
};

export type CompViewerDivision = {
  divisionUuid: string;
  name: string;
  /** Climbers still in the running on the live climb (in or through). */
  stillInCount: number;
  /** Best first, as the server ranks them. */
  rows: CompViewerRow[];
  /** Places 1 to 3, best first; shared places can make it longer. */
  podium: CompViewerRow[];
  /** Before the division's first climb is lit: the climb it joins at. */
  joinsAtClimb: number | null;
};

export type CompUpNow = {
  entrant: CompEntrantName;
  lives: CompLives;
  /** 1 for their first go on this climb. */
  attempt: number;
};

/** The shared call (SENT, LIFE LOST, OUT, WINNER), shown for 6 seconds from `at` on the server clock. */
export type CompViewerCall = {
  kind: CompCallKind;
  entrant: CompEntrantName;
  /** Epoch ms on the server clock when the call leaves the screen. */
  expiresAt: number;
};

/**
 * Where the viewer's own entry stands, in the order of a climber's day:
 * - `registered`: the category has not started.
 * - `division_waits`: started, their division joins at a later climb.
 * - `turns_before`: still in on the live climb, `count` climbers go before them.
 * - `next` / `on`: next on the mat, or on it.
 * - `through`: topped the live climb.
 * - `break`: the category is paused.
 * - `out`: out, with the climb and grade they reached.
 * - `done`: the category finished, with their place.
 * - `no_show`: marked absent.
 */
export type CompViewerYou =
  | { kind: 'registered' }
  | { kind: 'division_waits'; startClimb: number }
  | { kind: 'turns_before'; count: number }
  | { kind: 'next' }
  | { kind: 'on' }
  | { kind: 'through' }
  | { kind: 'break' }
  | { kind: 'out'; climbReached: number | null; gradeReached: string | null }
  | { kind: 'done'; place: number | null; sharedPlace: boolean; divisionName: string }
  | { kind: 'no_show' };

export type CompViewerYouBlock = {
  status: CompViewerYou;
  lives: CompLives;
  categoryName: string;
  divisionName: string;
};

/**
 * - `upcoming`: nothing has started.
 * - `live` / `break`: a category is live, or paused.
 * - `between`: a category finished and the next has not started.
 * - `finished`: every category is over.
 */
export type CompViewerStage = 'upcoming' | 'live' | 'break' | 'between' | 'finished';

export type CompViewerModel = {
  compUuid: string;
  gymUuid: string;
  boardUuid: string;
  compName: string;
  boardName: string;
  description: string | null;
  registrationUrl: string | null;
  startsAt: string | null;
  stage: CompViewerStage;
  /** The category the screen follows: live or paused, else the last finished, else the next. */
  focus: CompViewerCategory | null;
  /** The focus category's climb on the wall, while it is live or paused. */
  climb: CompViewerClimb | null;
  upNow: CompUpNow | null;
  /** Up to two, NEXT then THEN, if nobody tops or drops out. */
  upNext: CompEntrantName[];
  /** The focus category's divisions; empty before the live snapshot arrives. */
  divisions: CompViewerDivision[];
  call: CompViewerCall | null;
  /** Every category, by position. */
  schedule: CompViewerCategory[];
  /** The first category still to start after the focus, if any. */
  nextCategory: CompViewerCategory | null;
  /** Finished and published categories with their podiums, newest first. */
  results: Array<{ category: CompViewerCategory; divisions: CompViewerDivision[] }>;
  /** The viewer's entry in the focus category, if they have one there. */
  you: CompViewerYouBlock | null;
};

export type CompPhaseOrNone = CompLivePhase | null;

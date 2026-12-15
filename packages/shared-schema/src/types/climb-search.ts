import type { BetaVideoFilter } from '../beta-video-filter';
import type { Climb, HoldsFilter } from './climb';

/**
 * Bounding box on the board grid (same coordinate space as board_holes.x/y
 * and board_climbs edge columns). Used to filter search results to climbs
 * whose entire bounding box sits inside the zone.
 */
export type ZoneBoxInput = {
  edgeLeft: number;
  edgeRight: number;
  edgeBottom: number;
  edgeTop: number;
};

export type ZoneMatchMode = 'allHolds' | 'anyHold';

export type ClimbSearchInput = {
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  // A spray wall's uuid as a CAPABILITY: an unlisted wall's climbs are listable by
  // a caller holding it. Ignored on every other board type.
  sprayWallUuid?: string;
  // Pagination
  page?: number;
  pageSize?: number;
  // Filters
  gradeAccuracy?: string;
  minGrade?: number;
  maxGrade?: number;
  minAscents?: number;
  minRating?: number;
  sortBy?: string;
  sortOrder?: string;
  // Seed for the 'random' sort, keeping OFFSET pagination stable across pages.
  sortSeed?: string;
  name?: string;
  setter?: string[];
  onlyFollowedAuthors?: boolean;
  setterId?: number;
  onlyBenchmarks?: boolean;
  onlyTallClimbs?: boolean;
  onlyWideClimbs?: boolean;
  onlyWithBetaVideos?: boolean;
  betaVideoFilter?: BetaVideoFilter;
  // Hold filters: per-hold partial type→mode map (see HoldFilterEntry).
  holdsFilter?: HoldsFilter;
  // Personal progress filters
  hideAttempted?: boolean;
  hideCompleted?: boolean;
  showOnlyAttempted?: boolean;
  showOnlyCompleted?: boolean;
  // Personal rating filters, read from the user's own ticks at the browsed
  // angle. `minUserRating` keeps unrated climbs visible (0 = no minimum);
  // `onlyRatedByMe` drops them.
  minUserRating?: number;
  onlyRatedByMe?: boolean;
  /**
   * When true, the grade filter and the difficulty sort key off the climber's
   * own grade instead of the crowd's: the difficulty of their LATEST tick for
   * (user, board_type, climb_uuid, angle) that carries a difficulty, ordered by
   * (climbed_at DESC, uuid DESC), clamped to the boulder scale — falling back to
   * ROUND(display_difficulty) where they have never graded the climb. That
   * keeps a re-graded climb in the same band the row already displays (#4828).
   *
   * Requires an authenticated caller: `USER_SPECIFIC_SEARCH_PARAMS` lists it, so
   * the resolver resolves a userId for it and keeps the result out of the
   * shared cache. Anonymous searches fall back to the crowd's grade.
   */
  useMyGrades?: boolean;
  onlyDrafts?: boolean;
  /** OWN keeps the personal draft list; WALL shares spray drafts with wall readers. */
  draftScope?: 'OWN' | 'WALL';
  // Only climbs the user has hearted on this board. A heart is per climb, not
  // per angle, so it matches at every angle.
  onlyFavorited?: boolean;
  projectsOnly?: boolean;
  // Spray-wall hold integrity: INTACT keeps climbs that have lost no holds,
  // BROKEN keeps only the ones that have, ANY (and an absent value) adds no
  // filter. Reads the materialised `board_climbs.missing_hold_count`.
  holdIntegrity?: 'ANY' | 'INTACT' | 'BROKEN';
  // Resolve stats through the climb's own set angle when the browsed angle has
  // none (#5405). Opt-in on every board; omitted means off. On Woods, off also
  // narrows the list to the browsed angle's climbs, and a name search resolves
  // across angles regardless (#5642).
  crossAngleStats?: boolean;
  // Which grade minGrade/maxGrade compare against. UPSTREAM (and an absent value)
  // reads the board's own catalogue grade (display_difficulty) first; BOARDSESH
  // reads the model-generated Boardsesh grade first.
  gradeSource?: 'UPSTREAM' | 'BOARDSESH';
  // Climb-type toggles. Both undefined / both true → no frames_count filter.
  // Boulders only → `frames_count = 1`. Routes only → `frames_count > 1`.
  boulders?: boolean;
  routes?: boolean;
  // Zone filter — restrict climbs based on a user-drawn bounding box.
  zoneBox?: ZoneBoxInput;
  zoneMode?: ZoneMatchMode;
  // Quantum-only live coexistence filter. The client sends only occupied
  // placement IDs; controller user/route identities never cross this boundary.
  occupiedPlacementIds?: number[];
  maxOccupiedOverlap?: 0 | 1;
};

/**
 * Search params that require a userId to have any effect on query results.
 * Used by caching layers (Redis, CDN, SSR) to decide whether results are
 * user-specific or can be shared across all users.
 *
 * Type-checked against ClimbSearchInput so adding/removing a field here
 * causes a compile error if the type doesn't match.
 */
export const USER_SPECIFIC_SEARCH_PARAMS = [
  'onlyFollowedAuthors',
  'hideAttempted',
  'hideCompleted',
  'showOnlyAttempted',
  'showOnlyCompleted',
  'minUserRating',
  'onlyRatedByMe',
  // Personal grades re-key the grade filter, the difficulty sort AND the
  // projected myDifficulty off one climber's ticks, so such a search can no
  // longer be shared from the Redis/SSR cache — and, more importantly, the
  // resolver only resolves a userId when a param on this list is set, without
  // which the whole feature silently no-ops.
  'useMyGrades',
  'onlyDrafts',
  'onlyFavorited',
] as const satisfies ReadonlyArray<keyof ClimbSearchInput>;

export type ClimbSearchResult = {
  climbs: Climb[];
  totalCount: number;
  hasMore: boolean;
};

export type SetterStatsInput = {
  onlyFollowedAuthors?: boolean;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  search?: string;
  // Same opt-in as ClimbSearchInput.crossAngleStats. Only Woods reads it: omitted
  // or false, a setter's count covers only the climbs the default list shows at
  // `angle` (#5642). Every other board counts at every angle regardless.
  crossAngleStats?: boolean;
};

export type SetterStat = {
  setterUsername: string;
  climbCount: number;
};

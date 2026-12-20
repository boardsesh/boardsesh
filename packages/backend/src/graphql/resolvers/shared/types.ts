import type { Climb } from '@boardsesh/shared-schema';
import type { ParsedBoardRouteParameters, ClimbSearchParams } from '../../../db/queries/climbs/index';

/**
 * Context object passed from searchClimbs query to ClimbSearchResult field resolvers.
 * This allows each field (climbs, totalCount, hasMore) to be resolved independently.
 */
export type ClimbSearchContext = {
  params: ParsedBoardRouteParameters;
  searchParams: ClimbSearchParams;
  userId: string | undefined;
  signal?: AbortSignal;
  // Cached results to avoid duplicate queries when multiple fields are requested
  _pendingClimbs?: Promise<Climb[]>;
  _cachedClimbs?: Climb[];
  _cachedHasMore?: boolean;
  _cachedTotalCount?: number;
  /** True when the query has no user-specific filters and results can be cached in Redis */
  _isCacheable?: boolean;
};

/**
 * Input type for createSession mutation
 */
export type CreateSessionInput = {
  appWorkoutId?: string | null;
  appWorkoutSeed?: unknown;
  audience?: 'public' | 'unlisted' | 'followers' | 'invite_only' | null;
  boardPath: string;
  latitude: number;
  longitude: number;
  name?: string;
  discoverable: boolean;
  goal?: string;
  isPermanent?: boolean;
  boardIds?: number[];
  color?: string;
  /** Absent or null means public. */
  isPublic?: boolean | null;
};

/**
 * Maximum retries for version conflicts in queue operations
 */
export const MAX_RETRIES = 3;

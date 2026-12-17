import type { ClimbSearchInput } from './climb';

// Playlist types

export type SearchPlaylistsInput = {
  query: string;
  boardType?: string;
  layoutId?: number | null;
  preferBoardType?: string | null;
  preferLayoutId?: number | null;
  /** true: only Boardsesh mixes; false: only climbers' playlists; omitted: both. */
  generatedRecommendation?: boolean | null;
  limit?: number;
  offset?: number;
};

export type DiscoverablePlaylist = {
  id: string;
  uuid: string;
  boardType: string;
  layoutId?: number | null;
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  createdAt: string;
  updatedAt: string;
  climbCount: number;
  creatorId: string;
  creatorName: string;
  isGeneratedRecommendation: boolean;
  /** Which Boardsesh mix ('crowd-favorites', 'hidden-gems', 'fresh'); null for a climber's playlist. */
  generatedKind?: string | null;
  /** The angle a Boardsesh mix was picked for; null for a climber's playlist. */
  generatedAngle?: number | null;
};

export type SearchPlaylistsResult = {
  playlists: DiscoverablePlaylist[];
  totalCount: number;
  hasMore: boolean;
};

/** How a playlist's climbs are ordered. `position` is the playlist's own order. */
export type PlaylistClimbSort = 'position' | 'added' | 'difficulty' | 'quality' | 'ascents' | 'name' | 'random';

/**
 * Sort and filters for a playlist's climbs (`GetPlaylistClimbsInput.view`).
 *
 * The filter fields are the {@link ClimbSearchInput} filters a playlist can
 * apply, under the same names, so one mapper fills both. `onlyActiveBoard` is
 * the playlist's own: only the climbs that fit the active board.
 */
export type PlaylistClimbViewInput = Pick<
  ClimbSearchInput,
  | 'sortOrder'
  | 'sortSeed'
  | 'name'
  | 'minGrade'
  | 'maxGrade'
  | 'gradeAccuracy'
  | 'gradeSource'
  | 'useMyGrades'
  | 'minAscents'
  | 'minRating'
  | 'onlyBenchmarks'
  | 'setter'
  | 'onlyFollowedAuthors'
  | 'onlyTallClimbs'
  | 'onlyWideClimbs'
  | 'onlyWithBetaVideos'
  | 'betaVideoFilter'
  | 'boulders'
  | 'routes'
  | 'projectsOnly'
  | 'hideAttempted'
  | 'hideCompleted'
  | 'showOnlyAttempted'
  | 'showOnlyCompleted'
  | 'minUserRating'
  | 'onlyRatedByMe'
  | 'onlyFavorited'
  | 'holdsFilter'
  | 'zoneBox'
  | 'zoneMode'
> & {
  sortBy?: PlaylistClimbSort;
  onlyActiveBoard?: boolean;
};

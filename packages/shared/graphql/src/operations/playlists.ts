import type { PlaylistClimbViewInput, PrivacyPublicationInput } from '@boardsesh/shared-schema';
import { gql } from 'graphql-request';

// Fragment for playlist fields
export const PLAYLIST_FIELDS = gql`
  fragment PlaylistFields on Playlist {
    id
    uuid
    boardType
    layoutId
    name
    description
    isPublic
    color
    icon
    createdAt
    updatedAt
    lastAccessedAt
    climbCount
    userRole
    followerCount
    isFollowedByMe
    isPinnedByMe
  }
`;

// Get user's playlists for a board+layout
export const GET_USER_PLAYLISTS = gql`
  ${PLAYLIST_FIELDS}
  query GetUserPlaylists($input: GetUserPlaylistsInput!) {
    userPlaylists(input: $input) {
      ...PlaylistFields
    }
  }
`;

// Get all user's playlists across boards (optional board filter, paginated)
export const GET_ALL_USER_PLAYLISTS = gql`
  ${PLAYLIST_FIELDS}
  query GetAllUserPlaylists($input: GetAllUserPlaylistsInput!) {
    allUserPlaylists(input: $input) {
      playlists {
        ...PlaylistFields
      }
      totalCount
      hasMore
    }
  }
`;

// Get the authenticated user's pinned playlists
export const GET_MY_PINNED_PLAYLISTS = gql`
  ${PLAYLIST_FIELDS}
  query GetMyPinnedPlaylists($input: GetMyPinnedPlaylistsInput!) {
    myPinnedPlaylists(input: $input) {
      ...PlaylistFields
    }
  }
`;

// Pin a playlist (idempotent)
export const PIN_PLAYLIST = gql`
  mutation PinPlaylist($input: PinPlaylistInput!) {
    pinPlaylist(input: $input)
  }
`;

// Unpin a playlist (idempotent)
export const UNPIN_PLAYLIST = gql`
  mutation UnpinPlaylist($input: PinPlaylistInput!) {
    unpinPlaylist(input: $input)
  }
`;

// Get playlist by ID. Also reads who made it, how many climbers saved it and its
// grade band (for the share message), which only the detail page shows (kept out
// of PlaylistFields so the library lists, whose responses are recorded for
// screenshots, keep their documents).
export const GET_PLAYLIST = gql`
  ${PLAYLIST_FIELDS}
  query GetPlaylist($playlistId: ID!) {
    playlist(playlistId: $playlistId) {
      ...PlaylistFields
      creator {
        userId
        displayName
        avatarUrl
      }
      saveCount
      isSavedByMe
      primaryLayoutId
      layoutName
      gradeSummary {
        gradedClimbCount
        p10Difficulty
        p90Difficulty
      }
    }
  }
`;

// Get playlists containing a climb (returns playlist IDs)
export const GET_PLAYLISTS_FOR_CLIMB = gql`
  query GetPlaylistsForClimb($input: GetPlaylistsForClimbInput!) {
    playlistsForClimb(input: $input)
  }
`;

// Get playlist memberships for multiple climbs in a single request
export const GET_PLAYLISTS_FOR_CLIMBS = gql`
  query GetPlaylistsForClimbs($input: GetPlaylistsForClimbsInput!) {
    playlistsForClimbs(input: $input) {
      climbUuid
      playlistUuids
    }
  }
`;

// Create new playlist
export const CREATE_PLAYLIST = gql`
  ${PLAYLIST_FIELDS}
  mutation CreatePlaylist($input: CreatePlaylistInput!) {
    createPlaylist(input: $input) {
      ...PlaylistFields
    }
  }
`;

// Update playlist
export const UPDATE_PLAYLIST = gql`
  ${PLAYLIST_FIELDS}
  mutation UpdatePlaylist($input: UpdatePlaylistInput!) {
    updatePlaylist(input: $input) {
      ...PlaylistFields
    }
  }
`;

// Delete playlist
export const DELETE_PLAYLIST = gql`
  mutation DeletePlaylist($playlistId: ID!) {
    deletePlaylist(playlistId: $playlistId)
  }
`;

// Add climb to playlist
export const ADD_CLIMB_TO_PLAYLIST = gql`
  mutation AddClimbToPlaylist($input: AddClimbToPlaylistInput!) {
    addClimbToPlaylist(input: $input) {
      id
      playlistId
      climbUuid
      angle
      position
      addedAt
      wasAlreadyInPlaylist
    }
  }
`;

// Remove climb from playlist
export const REMOVE_CLIMB_FROM_PLAYLIST = gql`
  mutation RemoveClimbFromPlaylist($input: RemoveClimbFromPlaylistInput!) {
    removeClimbFromPlaylist(input: $input)
  }
`;

// Reorder a climb within a playlist (single move to a new 0-based index)
export const REORDER_PLAYLIST_CLIMB = gql`
  mutation ReorderPlaylistClimb($input: ReorderPlaylistClimbInput!) {
    reorderPlaylistClimb(input: $input)
  }
`;

// Get climbs in a playlist with full climb data
export const GET_PLAYLIST_CLIMBS = gql`
  query GetPlaylistClimbs($input: GetPlaylistClimbsInput!) {
    playlistClimbs(input: $input) {
      climbs {
        uuid
        layoutId
        boardType
        setter_username
        name
        description
        frames
        framesCount
        framesPace
        controllerRouteUuid
        angle
        ascensionist_count
        difficulty
        quality_average
        stars
        difficulty_error
        benchmark_difficulty
        boardseshDifficulty
        boardseshConfidence
        compatibleSizeIds
        characteristics
        is_no_match
      }
      totalCount
      unfilteredCount
      hasMore
    }
  }
`;

// TypeScript types for operations

export type Playlist = {
  id: string;
  uuid: string;
  boardType: string;
  layoutId?: number | null; // Nullable for Aurora-synced circuits
  name: string;
  description?: string;
  isPublic: boolean;
  color?: string;
  icon?: string;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt?: string | null;
  climbCount: number;
  userRole?: string;
  followerCount: number;
  isFollowedByMe: boolean;
  isPinnedByMe: boolean;
  /** Who made it. Only GET_PLAYLIST and GET_LIBRARY_PLAYLISTS select it. */
  creator?: PlaylistCreatorSummary | null;
  /** "Saved by N": climbers other than the owner. Only GET_PLAYLIST selects it. */
  saveCount?: number;
  /** Saved (pinned, or followed from an older app). Only GET_PLAYLIST selects it. */
  isSavedByMe?: boolean;
  /** layoutId, else the layout most of its climbs are on. */
  primaryLayoutId?: number | null;
  /** Catalogue name of primaryLayoutId ("Kilter Board Original"). */
  layoutName?: string | null;
  /**
   * The playlist's grade band, for the share message and the mobile cover.
   * GET_PLAYLIST, the Discover documents and the mobile quick grid's documents
   * select it; null means no climb on it has a grade yet.
   */
  gradeSummary?: PlaylistGradeSummary | null;
  /**
   * Its first climbs by position, for the cover art. Only the mobile app's
   * Discover operations select it; every other document leaves it undefined.
   */
  coverClimbs?: PlaylistCoverClimb[];
};

/**
 * One climb a playlist's cover draws: enough to render it, nothing more. The
 * client builds the size and sets from `layoutId` (and `compatibleSizeIds` on Woods).
 */
export type PlaylistCoverClimb = {
  uuid: string;
  frames: string;
  layoutId: number;
  /** Null when the server has no size data for it. */
  compatibleSizeIds?: number[] | null;
  /** The angle it was added at, else the setter's. Null when neither is known. */
  angle?: number | null;
};

/** A playlist creator's public name and picture; open their profile with userId. */
export type PlaylistCreatorSummary = {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
};

/** Which playlists a library list holds: made by you, saved, or both. */
export type PlaylistLibrarySource = 'OWNED' | 'SAVED' | 'ALL';

export type GetAllUserPlaylistsInput = {
  /** Omitted means OWNED (what older apps get). */
  source?: PlaylistLibrarySource;
  boardType?: string;
  layoutId?: number;
  page?: number;
  pageSize?: number;
};

export type GetAllUserPlaylistsQueryVariables = {
  input: GetAllUserPlaylistsInput;
};

export type AllUserPlaylistsResult = {
  playlists: Playlist[];
  totalCount: number;
  hasMore: boolean;
  /**
   * Same-source playlists the board filter left out. Only GET_LIBRARY_PLAYLISTS
   * selects it; null without a board filter.
   */
  otherBoardsCount?: number | null;
};

export type GetAllUserPlaylistsQueryResponse = {
  allUserPlaylists: AllUserPlaylistsResult;
};

export type GetMyPinnedPlaylistsInput = {
  boardType?: string;
  layoutId?: number;
};

export type GetMyPinnedPlaylistsQueryVariables = {
  input: GetMyPinnedPlaylistsInput;
};

export type GetMyPinnedPlaylistsQueryResponse = {
  myPinnedPlaylists: Playlist[];
};

export type PinPlaylistInput = {
  playlistUuid: string;
};

export type PinPlaylistMutationVariables = {
  input: PinPlaylistInput;
};

export type PinPlaylistMutationResponse = {
  pinPlaylist: boolean;
};

export type UnpinPlaylistMutationVariables = {
  input: PinPlaylistInput;
};

export type UnpinPlaylistMutationResponse = {
  unpinPlaylist: boolean;
};

export type GetUserPlaylistsInput = {
  boardType: string;
  layoutId: number;
};

export type GetUserPlaylistsQueryVariables = {
  input: GetUserPlaylistsInput;
};

export type GetUserPlaylistsQueryResponse = {
  userPlaylists: Playlist[];
};

export type GetPlaylistQueryVariables = {
  playlistId: string;
};

export type GetPlaylistQueryResponse = {
  playlist: Playlist | null;
};

export type GetPlaylistsForClimbInput = {
  boardType: string;
  layoutId: number;
  climbUuid: string;
};

export type GetPlaylistsForClimbQueryVariables = {
  input: GetPlaylistsForClimbInput;
};

export type GetPlaylistsForClimbQueryResponse = {
  playlistsForClimb: string[];
};

export type GetPlaylistsForClimbsInput = {
  boardType: string;
  layoutId: number;
  climbUuids: string[];
};

export type GetPlaylistsForClimbsQueryVariables = {
  input: GetPlaylistsForClimbsInput;
};

export type ClimbPlaylistMembership = {
  climbUuid: string;
  playlistUuids: string[];
};

export type GetPlaylistsForClimbsQueryResponse = {
  playlistsForClimbs: ClimbPlaylistMembership[];
};

export type CreatePlaylistInput = {
  privacy?: PrivacyPublicationInput;
  uuid?: string;
  boardType: string;
  layoutId: number;
  name: string;
  description?: string;
  color?: string;
  icon?: string;
};

export type CreatePlaylistMutationVariables = {
  input: CreatePlaylistInput;
};

export type CreatePlaylistMutationResponse = {
  createPlaylist: Playlist;
};

export type UpdatePlaylistInput = {
  privacy?: PrivacyPublicationInput;
  playlistId: string;
  name?: string;
  description?: string;
  isPublic?: boolean;
  color?: string;
  icon?: string;
};

export type UpdatePlaylistMutationVariables = {
  input: UpdatePlaylistInput;
};

export type UpdatePlaylistMutationResponse = {
  updatePlaylist: Playlist;
};

export type DeletePlaylistMutationVariables = {
  playlistId: string;
};

export type DeletePlaylistMutationResponse = {
  deletePlaylist: boolean;
};

export type AddClimbToPlaylistInput = {
  playlistId: string;
  climbUuid: string;
  angle: number;
};

export type AddClimbToPlaylistMutationVariables = {
  input: AddClimbToPlaylistInput;
};

export type AddClimbToPlaylistMutationResponse = {
  addClimbToPlaylist: {
    id: string;
    playlistId: string;
    climbUuid: string;
    angle: number;
    position: number;
    addedAt: string;
    // True when the climb was already in the playlist and the add was an
    // idempotent no-op. Null/undefined against a server that predates the field.
    wasAlreadyInPlaylist: boolean | null;
  };
};

export type RemoveClimbFromPlaylistInput = {
  playlistId: string;
  climbUuid: string;
};

export type RemoveClimbFromPlaylistMutationVariables = {
  input: RemoveClimbFromPlaylistInput;
};

export type RemoveClimbFromPlaylistMutationResponse = {
  removeClimbFromPlaylist: boolean;
};

export type ReorderPlaylistClimbInput = {
  playlistId: string;
  climbUuid: string;
  newIndex: number;
};

export type ReorderPlaylistClimbMutationVariables = {
  input: ReorderPlaylistClimbInput;
};

export type ReorderPlaylistClimbMutationResponse = {
  reorderPlaylistClimb: boolean;
};

export type GetPlaylistClimbsInput = {
  playlistId: string;
  boardName?: string;
  layoutId?: number;
  sizeId?: number;
  setIds?: string;
  angle?: number;
  // All-boards mode only: render on-active-board climbs' grades at the user's
  // selected angle instead of the added-at / most-ascents fallback.
  activeBoardName?: string;
  activeAngle?: number;
  // All-boards mode only: the rest of the active board, read by the view's
  // active-board filters. Each needs activeBoardName.
  activeLayoutId?: number;
  activeSizeId?: number;
  activeSetIds?: string;
  // Sort and filters. Omit for the playlist's own order; `toPlaylistClimbViewInput`
  // (@boardsesh/climb-filters) returns undefined for a fresh playlist so the
  // default request stays as it was.
  view?: PlaylistClimbViewInput;
  page?: number;
  pageSize?: number;
};

export type GetPlaylistClimbsQueryVariables = {
  input: GetPlaylistClimbsInput;
};

export type PlaylistClimbsResult = {
  climbs: Array<{
    uuid: string;
    layoutId?: number | null;
    boardType?: string;
    setter_username: string;
    name: string;
    description: string;
    frames: string;
    framesCount?: number | null;
    framesPace?: number | null;
    controllerRouteUuid?: string | null;
    angle: number;
    ascensionist_count: number;
    difficulty: string;
    quality_average: string;
    stars: number;
    difficulty_error: string;
    benchmark_difficulty: string | null;
    boardseshDifficulty?: number | null;
    boardseshConfidence?: string | null;
    compatibleSizeIds?: number[] | null;
    characteristics?: string[] | null;
    is_no_match?: boolean | null;
  }>;
  totalCount: number;
  // The playlist's count with no view filter applied (null unless the view
  // filters): the "12 of 117 climbs" line. GET_PLAYLIST_CLIMBS selects it, so a
  // client sending it needs a backend that has the field (#6651, PR 1).
  unfilteredCount?: number | null;
  hasMore: boolean;
};

export type GetPlaylistClimbsQueryResponse = {
  playlistClimbs: PlaylistClimbsResult;
};

// The setter picker in a playlist's filter sheet (#6651). A user playlist by
// playlistId, or a logbook smart list by smartType + userId.
export const GET_PLAYLIST_SETTERS = gql`
  query GetPlaylistSetters($input: PlaylistSettersInput!) {
    playlistSetters(input: $input) {
      username
      climbCount
    }
  }
`;

export type PlaylistSettersInput = {
  playlistId?: string;
  smartType?: SmartPlaylistType;
  userId?: string;
  boardName?: string;
  layoutId?: number;
  sizeId?: number;
  setIds?: string;
  search?: string;
};

export type PlaylistSetter = {
  username: string;
  climbCount: number;
};

export type GetPlaylistSettersQueryResponse = {
  playlistSetters: PlaylistSetter[];
};

// ============================================
// Discover Playlists Types and Operations
// ============================================

// Playlist creator info for autocomplete
export type PlaylistCreator = {
  userId: string;
  displayName: string;
  /** Only search's Climbers section selects it. */
  avatarUrl?: string | null;
  playlistCount: number;
};

// Discoverable playlist with creator info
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
  /** Who made it, with their picture. GET_USER_PUBLIC_PLAYLISTS and mobile's Discover cover documents select it. */
  creator?: PlaylistCreatorSummary;
  /** "Saved by N". GET_USER_PUBLIC_PLAYLISTS and mobile's Discover cover documents select it. */
  saveCount?: number;
  /**
   * The layout it is for: its own layoutId, else the layout most of its climbs
   * are on. DISCOVER_PLAYLISTS and GET_USER_PUBLIC_PLAYLISTS select it; null when neither names one.
   */
  primaryLayoutId?: number | null;
  /**
   * Catalogue name of `primaryLayoutId` ("Kilter Board Original"). `SEARCH_PLAYLISTS`
   * and GET_USER_PUBLIC_PLAYLISTS select it; null when unknown and always for spray walls.
   */
  layoutName?: string | null;
  isGeneratedRecommendation: boolean;
  /**
   * The playlist's grade band. `DISCOVER_PLAYLISTS`, `SEARCH_PLAYLISTS` and
   * GET_USER_PUBLIC_PLAYLISTS select it, so a row from another query leaves it
   * undefined; null means no climb has a grade (or a server that does not band
   * search results yet).
   */
  gradeSummary?: PlaylistGradeSummary | null;
  /**
   * A Boardsesh-made list's kind: 'crowd-favorites', 'hidden-gems', 'fresh' or 'new-benchmarks';
   * null for a climber's playlist. Only `SEARCH_PLAYLISTS` selects it; clients
   * fall back to reading the kind off the stored name.
   */
  generatedKind?: string | null;
  /** A Boardsesh-made list's board angle; null for a climber's playlist. */
  generatedAngle?: number | null;
  /**
   * Its first climbs by position, for the cover art. Only the mobile app's
   * Discover operations select it; every other document leaves it undefined.
   */
  coverClimbs?: PlaylistCoverClimb[];
};

/** Difficulty ids on the playlist board's grade scale (10th..90th percentile band). */
export type PlaylistGradeSummary = {
  gradedClimbCount: number;
  p10Difficulty: number;
  p90Difficulty: number;
};

/** The kinds of list Boardsesh makes, by the slug that ends their stored key. */
export type GeneratedPlaylistKind = 'crowd-favorites' | 'hidden-gems' | 'fresh' | 'new-benchmarks';

export type DiscoverPlaylistsInput = {
  boardType?: string;
  layoutId?: number;
  sizeId?: number | null;
  angle?: number | null;
  name?: string;
  creatorIds?: string[];
  /** Leave these creators out — the viewer's own, on a discovery surface. */
  excludeCreatorIds?: string[];
  /** Inclusive climb-count floor. */
  minClimbs?: number;
  /** Inclusive climb-count ceiling. */
  maxClimbs?: number;
  generatedRecommendation?: boolean | null;
  /** One kind of Boardsesh mix. Read from the stored key. */
  generatedKind?: GeneratedPlaylistKind | null;
  /** Leave these kinds of Boardsesh mix out; climbers' playlists stay. */
  excludeGeneratedKinds?: GeneratedPlaylistKind[] | null;
  /** Lowest difficulty id the band may start at (the playlist's 10th-percentile grade). */
  minGrade?: number | null;
  /** Highest difficulty id the band may end at (the playlist's 90th-percentile grade). */
  maxGrade?: number | null;
  /** Only playlists by climbers the signed-in viewer follows. Empty when signed out. */
  followedOnly?: boolean | null;
  sortBy?: 'recent' | 'popular';
  page?: number;
  pageSize?: number;
};

export type DiscoverPlaylistsResult = {
  playlists: DiscoverablePlaylist[];
  totalCount: number;
  hasMore: boolean;
};

export type DiscoverPlaylistsQueryVariables = {
  input: DiscoverPlaylistsInput;
};

export type DiscoverPlaylistsQueryResponse = {
  discoverPlaylists: DiscoverPlaylistsResult;
};

export type GetPlaylistCreatorsInput = {
  boardType: string;
  layoutId: number;
  searchQuery?: string;
};

export type GetPlaylistCreatorsQueryVariables = {
  input: GetPlaylistCreatorsInput;
};

export type GetPlaylistCreatorsQueryResponse = {
  playlistCreators: PlaylistCreator[];
};

// Discover public playlists
export const DISCOVER_PLAYLISTS = gql`
  query DiscoverPlaylists($input: DiscoverPlaylistsInput!) {
    discoverPlaylists(input: $input) {
      playlists {
        id
        uuid
        boardType
        layoutId
        name
        description
        color
        icon
        createdAt
        updatedAt
        climbCount
        creatorId
        creatorName
        primaryLayoutId
        isGeneratedRecommendation
        gradeSummary {
          gradedClimbCount
          p10Difficulty
          p90Difficulty
        }
      }
      totalCount
      hasMore
    }
  }
`;

// How many community playlists Discover has at each width, for its empty-state
// ladder ("Other MoonBoard sets · 3", "All boards · 2,140").
export const GET_PLAYLIST_SCOPE_COUNTS = gql`
  query GetPlaylistScopeCounts($input: PlaylistScopeCountsInput!) {
    playlistScopeCounts(input: $input) {
      boardType
      layoutId
      layoutCount
      boardTypeCount
      allBoardsCount
      otherLayouts {
        layoutId
        layoutName
        count
      }
    }
  }
`;

export type PlaylistScopeCountsInput = {
  boardType: string;
  layoutId?: number;
};

export type PlaylistLayoutCount = {
  layoutId: number;
  layoutName?: string | null;
  count: number;
};

/** Community playlists (public, not generated, not the viewer's own) at each width. */
export type PlaylistScopeCounts = {
  boardType: string;
  layoutId?: number | null;
  layoutCount: number;
  boardTypeCount: number;
  allBoardsCount: number;
  otherLayouts: PlaylistLayoutCount[];
};

export type GetPlaylistScopeCountsQueryVariables = {
  input: PlaylistScopeCountsInput;
};

export type GetPlaylistScopeCountsQueryResponse = {
  playlistScopeCounts: PlaylistScopeCounts;
};

// Get playlist creators for autocomplete
export const GET_PLAYLIST_CREATORS = gql`
  query GetPlaylistCreators($input: GetPlaylistCreatorsInput!) {
    playlistCreators(input: $input) {
      userId
      displayName
      playlistCount
    }
  }
`;

// Update playlist last accessed timestamp
export const UPDATE_PLAYLIST_LAST_ACCESSED = gql`
  mutation UpdatePlaylistLastAccessed($playlistId: ID!) {
    updatePlaylistLastAccessed(playlistId: $playlistId)
  }
`;

export type UpdatePlaylistLastAccessedMutationVariables = {
  playlistId: string;
};

export type UpdatePlaylistLastAccessedMutationResponse = {
  updatePlaylistLastAccessed: boolean;
};

// ============================================
// Search Playlists (Global) Types and Operations
// ============================================

// Search for playlists on every board (Discover's search, #8387). Rows carry
// their board, so a result from another wall names it. `creators` is the
// Climbers section: first page only, the server sends none on later pages.
export const SEARCH_PLAYLISTS = gql`
  query SearchPlaylists($input: SearchPlaylistsInput!) {
    searchPlaylists(input: $input) {
      playlists {
        id
        uuid
        boardType
        layoutId
        primaryLayoutId
        layoutName
        name
        description
        color
        icon
        climbCount
        creatorId
        creatorName
        isGeneratedRecommendation
        createdAt
        updatedAt
        generatedKind
        generatedAngle
        gradeSummary {
          gradedClimbCount
          p10Difficulty
          p90Difficulty
        }
      }
      totalCount
      hasMore
      creators {
        userId
        displayName
        avatarUrl
        playlistCount
      }
    }
  }
`;

export type SearchPlaylistsInput = {
  query: string;
  /** Filter to one board type. */
  boardType?: string;
  /** Filter to one layout, with `boardType`. */
  layoutId?: number;
  /** Rank this board type first without filtering the others out. */
  preferBoardType?: string;
  /** With `preferBoardType`: rank this layout above the rest of the board type. */
  preferLayoutId?: number;
  /** true: Boardsesh-made lists only; false: climber-made only; omitted: both. */
  generatedRecommendation?: boolean;
  limit?: number;
  offset?: number;
};

export type SearchPlaylistsQueryVariables = {
  input: SearchPlaylistsInput;
};

export type SearchPlaylistsResult = {
  playlists: DiscoverablePlaylist[];
  totalCount: number;
  hasMore: boolean;
  /** Climbers whose name matches, most playlists first. Empty after the first page. */
  creators: PlaylistCreator[];
};

export type SearchPlaylistsQueryResponse = {
  searchPlaylists: SearchPlaylistsResult;
};

// ============================================
// Playlist Follow Types and Operations
// ============================================

export const FOLLOW_PLAYLIST = gql`
  mutation FollowPlaylist($input: FollowPlaylistInput!) {
    followPlaylist(input: $input)
  }
`;

export const UNFOLLOW_PLAYLIST = gql`
  mutation UnfollowPlaylist($input: FollowPlaylistInput!) {
    unfollowPlaylist(input: $input)
  }
`;

export type FollowPlaylistInput = {
  playlistUuid: string;
};

export type FollowPlaylistMutationVariables = {
  input: FollowPlaylistInput;
};

export type FollowPlaylistMutationResponse = {
  followPlaylist: boolean;
};

export type UnfollowPlaylistMutationVariables = {
  input: FollowPlaylistInput;
};

export type UnfollowPlaylistMutationResponse = {
  unfollowPlaylist: boolean;
};

// ============================================
// Smart (computed) Playlist Types and Operations
// ============================================

export type SmartPlaylistType =
  | 'FIVE_STARS'
  | 'MOST_REPEATED'
  | 'PROJECTS'
  | 'LIKED_CLIMBS'
  | 'CREATED_CLIMBS'
  | 'RECOMMENDED_CROWD_FAVORITES'
  | 'RECOMMENDED_HIDDEN_GEMS'
  | 'RECOMMENDED_AT_LEVEL'
  | 'RECOMMENDED_FRESH';

export type SmartPlaylistMeta = {
  type: SmartPlaylistType;
  userId: string;
  userName: string;
  userAvatar: string | null;
  climbCount: number;
};

export type SmartPlaylistResult = {
  meta: SmartPlaylistMeta;
  climbs: PlaylistClimbsResult['climbs'];
  totalCount: number;
  // The list's count with no view filter applied (null unless the view filters):
  // the "12 of 117 climbs" line. GET_SMART_PLAYLIST selects it, so a client
  // sending it needs a backend that has the field (#6651, PR 3a).
  unfilteredCount?: number | null;
  hasMore: boolean;
};

export type GetSmartPlaylistInput = {
  type: SmartPlaylistType;
  userId: string;
  boardName?: string;
  /** Recommendation: the specific owned board (uuid) to recommend for. */
  boardUuid?: string;
  /** Recommendation board-size override (size the user is browsing). */
  sizeId?: number;
  /** Recommendation board-angle override. */
  angle?: number;
  // The active board, read only by a view's active-board filters (progress,
  // ratings, holds, "fits my board"). activeBoardName and activeAngle go
  // together; the rest each need activeBoardName.
  activeBoardName?: string;
  activeAngle?: number;
  activeLayoutId?: number;
  activeSizeId?: number;
  activeSetIds?: string;
  // Sort and filters, on the logbook lists only (Liked, Five Stars, Projects,
  // Most repeated); a recommendation rejects one. Omit for the list's own order
  // with no filter, so the default request stays as it was.
  view?: PlaylistClimbViewInput;
  page?: number;
  pageSize?: number;
};

export type GetSmartPlaylistQueryVariables = {
  input: GetSmartPlaylistInput;
};

export type GetSmartPlaylistQueryResponse = {
  smartPlaylist: SmartPlaylistResult;
};

export type SmartPlaylistCount = {
  type: SmartPlaylistType;
  count: number;
};

export type GetMySmartPlaylistCountsQueryResponse = {
  mySmartPlaylistCounts: SmartPlaylistCount[];
};

export const GET_SMART_PLAYLIST = gql`
  query GetSmartPlaylist($input: GetSmartPlaylistInput!) {
    smartPlaylist(input: $input) {
      meta {
        type
        userId
        userName
        userAvatar
        climbCount
      }
      climbs {
        uuid
        layoutId
        boardType
        setter_username
        name
        description
        frames
        framesCount
        framesPace
        controllerRouteUuid
        angle
        ascensionist_count
        difficulty
        quality_average
        stars
        difficulty_error
        benchmark_difficulty
        boardseshDifficulty
        boardseshConfidence
        compatibleSizeIds
        characteristics
        is_no_match
      }
      totalCount
      unfilteredCount
      hasMore
    }
  }
`;

export const GET_MY_SMART_PLAYLIST_COUNTS = gql`
  query GetMySmartPlaylistCounts {
    mySmartPlaylistCounts {
      type
      count
    }
  }
`;

export type SmartPlaylistDraftCount = {
  type: SmartPlaylistType;
  /** CREATED_CLIMBS only: the owner's drafts on every board. Null on the other rows. */
  draftCount: number | null;
};

export type GetMyDraftClimbCountQueryResponse = {
  mySmartPlaylistCounts: SmartPlaylistDraftCount[];
};

/**
 * The signed-in climber's draft count on every board. Its own document, not a
 * field on GetMySmartPlaylistCounts, so an older backend that lacks
 * `draftCount` fails only this read and Discover's cards keep their counts.
 */
export const GET_MY_DRAFT_CLIMB_COUNT = gql`
  query GetMyDraftClimbCount {
    mySmartPlaylistCounts {
      type
      draftCount
    }
  }
`;

// ============================================
// Save + credit (#8387): save a playlist, list a library by source, and list
// a climber's public playlists from every board.
// ============================================

export const SAVE_PLAYLIST = gql`
  mutation SavePlaylist($input: SavePlaylistInput!) {
    savePlaylist(input: $input)
  }
`;

export const UNSAVE_PLAYLIST = gql`
  mutation UnsavePlaylist($input: SavePlaylistInput!) {
    unsavePlaylist(input: $input)
  }
`;

export type SavePlaylistInput = {
  playlistUuid: string;
};

export type SavePlaylistMutationVariables = {
  input: SavePlaylistInput;
};

export type SavePlaylistMutationResponse = {
  savePlaylist: boolean;
};

export type UnsavePlaylistMutationResponse = {
  unsavePlaylist: boolean;
};

/**
 * The library list with its source (made by you / saved / both). A separate
 * operation from GET_ALL_USER_PLAYLISTS so that document, which older screens
 * and the recorded screenshot fixtures use, stays as it is. Saved rows carry
 * their creator and board name.
 */
export const GET_LIBRARY_PLAYLISTS = gql`
  ${PLAYLIST_FIELDS}
  query GetLibraryPlaylists($input: GetAllUserPlaylistsInput!) {
    allUserPlaylists(input: $input) {
      playlists {
        ...PlaylistFields
        creator {
          userId
          displayName
          avatarUrl
        }
        primaryLayoutId
        layoutName
      }
      totalCount
      hasMore
      otherBoardsCount
    }
  }
`;

export type UserPublicPlaylistsInput = {
  userId: string;
  /** Omit for every board. */
  boardType?: string;
  sortBy?: 'recent' | 'popular';
  page?: number;
  pageSize?: number;
};

export type GetUserPublicPlaylistsQueryVariables = {
  input: UserPublicPlaylistsInput;
};

export type GetUserPublicPlaylistsQueryResponse = {
  userPublicPlaylists: DiscoverPlaylistsResult;
};

/** A climber's public playlists from every board: their profile shelf and "More by". */
export const GET_USER_PUBLIC_PLAYLISTS = gql`
  query GetUserPublicPlaylists($input: UserPublicPlaylistsInput!) {
    userPublicPlaylists(input: $input) {
      playlists {
        id
        uuid
        boardType
        layoutId
        name
        description
        color
        icon
        createdAt
        updatedAt
        climbCount
        creatorId
        creatorName
        creator {
          userId
          displayName
          avatarUrl
        }
        saveCount
        primaryLayoutId
        layoutName
        isGeneratedRecommendation
        gradeSummary {
          gradedClimbCount
          p10Difficulty
          p90Difficulty
        }
      }
      totalCount
      hasMore
    }
  }
`;

export const playlistsTypeDefs = /* GraphQL */ `
  # ============================================
  # Playlist Types
  # ============================================

  """
  A user-created collection of climbs.
  """
  type Playlist {
    "Database ID"
    id: ID!
    "Unique identifier"
    uuid: ID!
    "Board type"
    boardType: String!
    "Layout ID (null for Aurora-synced circuits)"
    layoutId: Int
    "Playlist name"
    name: String!
    "Optional description"
    description: String
    "Whether publicly visible"
    isPublic: Boolean!
    "Display color"
    color: String
    "Display icon"
    icon: String
    "When created (ISO 8601)"
    createdAt: String!
    "When last updated (ISO 8601)"
    updatedAt: String!
    "When last accessed/viewed (ISO 8601)"
    lastAccessedAt: String
    "Number of climbs in playlist"
    climbCount: Int!
    "Current user's role (owner/editor/viewer)"
    userRole: String
    "Number of users following this playlist"
    followerCount: Int!
    "Whether the current user follows this playlist"
    isFollowedByMe: Boolean!
    "Whether the current user has pinned this playlist (false when unauthenticated)"
    isPinnedByMe: Boolean!
    "Grade spread of the playlist's climbs. Null when none of its climbs has a grade yet."
    gradeSummary: PlaylistGradeSummary
    "Who made it: the owner's public name and picture. Null only for a playlist with no owner."
    creator: PlaylistCreatorSummary
    """
    "Saved by N": climbers other than the owner who saved it. Saving writes a pin;
    a follow from an older app counts too, and a climber who did both counts once.
    """
    saveCount: Int!
    "Whether the current user saved it: pinned it, or followed it from an older app. False when unauthenticated."
    isSavedByMe: Boolean!
    """
    The layout it is for: layoutId, else the layout most of its climbs are on
    (how Discover scopes a synced circuit). Null when neither says one layout.
    """
    primaryLayoutId: Int
    "Catalogue name of primaryLayoutId, e.g. Kilter Board Original. Null when unknown, and always for spray walls."
    layoutName: String
    """
    The list's first climbs in the author's order that the viewer may see, for
    its cover art. Only published, listed climbs not hidden by moderation, on
    the playlist's board, that have holds; private spray walls and unreleased
    Quantum climbs follow the same rules as playlistClimbs. A skipped climb's
    place goes to the next one. limit is clamped to 1-3. Empty when there is
    nothing to draw, or when the lookup fails.
    """
    coverClimbs(limit: Int = 1): [PlaylistCoverClimb!]!
  }

  """
  One climb on a playlist's cover: enough to draw it on the playlist's board.
  Build the size and sets from layoutId (and compatibleSizeIds on Woods).
  """
  type PlaylistCoverClimb {
    "Climb UUID"
    uuid: ID!
    "Encoded hold positions and colors"
    frames: String!
    "Layout the climb was set on"
    layoutId: Int!
    "Product sizes the climb fits on. Null when the server has no compatibility data for it."
    compatibleSizeIds: [Int!]
    "The angle it was added to the playlist at, else the setter's angle. Null when neither is known."
    angle: Int
  }

  """
  A playlist creator's public name and picture, the same two fields their
  public profile shows. Open their profile with userId.
  """
  type PlaylistCreatorSummary {
    "User ID"
    userId: ID!
    "Display name"
    displayName: String!
    "Avatar URL"
    avatarUrl: String
  }

  """
  Count of favorited climbs per board.
  """
  type FavoritesCount {
    "Board name"
    boardName: String!
    "Number of favorited climbs"
    count: Int!
  }

  """
  A climb within a playlist.
  """
  type PlaylistClimb {
    "Database ID"
    id: ID!
    "Playlist ID"
    playlistId: ID!
    "UUID of the climb"
    climbUuid: String!
    "Board angle (null for Aurora circuits)"
    angle: Int
    "Position in playlist"
    position: Int!
    "When added (ISO 8601)"
    addedAt: String!
    """
    Populated only by addClimbToPlaylist: true when the climb was already in the
    playlist and the add was an idempotent no-op, false when this call inserted
    the row. Null everywhere else (list/detail reads never set it). Clients read
    it to skip the optimistic climb-count bump on a duplicate add.
    """
    wasAlreadyInPlaylist: Boolean
  }

  """
  Input for creating a playlist.
  """
  input CreatePlaylistInput {
    privacy: PrivacyPublicationInput
    "Optional client-generated UUID for offline idempotent replay"
    uuid: ID
    "Board type"
    boardType: String!
    "Layout ID"
    layoutId: Int!
    "Playlist name"
    name: String!
    "Optional description"
    description: String
    "Display color"
    color: String
    "Display icon"
    icon: String
  }

  """
  Input for updating a playlist.
  """
  input UpdatePlaylistInput {
    privacy: PrivacyPublicationInput
    "Playlist ID to update"
    playlistId: ID!
    "New name"
    name: String
    "New description"
    description: String
    "New visibility setting"
    isPublic: Boolean
    "New color"
    color: String
    "New icon"
    icon: String
  }

  """
  Input for adding a climb to a playlist.
  """
  input AddClimbToPlaylistInput {
    "Target playlist ID"
    playlistId: ID!
    "Climb UUID to add"
    climbUuid: String!
    "Board angle for this entry"
    angle: Int!
  }

  """
  Input for removing a climb from a playlist.
  """
  input RemoveClimbFromPlaylistInput {
    "Playlist ID"
    playlistId: ID!
    "Climb UUID to remove"
    climbUuid: String!
  }

  """
  Input for reordering a climb within a playlist (single move).
  """
  input ReorderPlaylistClimbInput {
    "Playlist ID"
    playlistId: ID!
    "Climb UUID to move"
    climbUuid: String!
    "Target 0-based index in the playlist's full ordered list"
    newIndex: Int!
  }

  """
  Input for getting user's playlists.
  """
  input GetUserPlaylistsInput {
    "Filter by board type"
    boardType: String!
    "Filter by layout ID"
    layoutId: Int!
  }

  """
  Which playlists a library list holds. OWNED is the ones you made, SAVED the
  ones you saved (pinned, or followed from an older app), your own pinned ones
  included, and ALL both.
  """
  enum PlaylistLibrarySource {
    OWNED
    SAVED
    ALL
  }

  """
  Input for getting all user's playlists across boards.
  """
  input GetAllUserPlaylistsInput {
    """
    Which playlists to list. Omitted means OWNED, the list this query always
    returned. SAVED and ALL are ordered by when you last saved or used each one.
    """
    source: PlaylistLibrarySource
    "Optional filter by board type"
    boardType: String
    "Optional filter by layout ID (includes playlists with null layoutId)"
    layoutId: Int
    "Page number (0-indexed)"
    page: Int
    "Page size"
    pageSize: Int
  }

  """
  Result of fetching the authenticated user's playlists, paginated.
  """
  type AllUserPlaylistsResult {
    "List of playlists"
    playlists: [Playlist!]!
    "Total count across all pages"
    totalCount: Int!
    "Whether more are available"
    hasMore: Boolean!
    """
    Playlists of the same source that the board filter left out: "4 more saved
    on other boards". Null when no boardType or layoutId was given. Only counted
    when selected.
    """
    otherBoardsCount: Int
  }

  """
  Input for saving or unsaving a playlist.
  """
  input SavePlaylistInput {
    "The playlist UUID"
    playlistUuid: ID!
  }

  """
  Input for a climber's public playlists, for their profile and "More by".
  """
  input UserPublicPlaylistsInput {
    "Whose playlists"
    userId: ID!
    "Optional filter by board type. Omit for every board."
    boardType: String
    "Sort by: 'recent' (default) or 'popular' (most saved, then size)"
    sortBy: String
    "Page number (0-indexed)"
    page: Int
    "Page size (max 100)"
    pageSize: Int
  }

  """
  Input for pinning/unpinning a playlist.
  """
  input PinPlaylistInput {
    "The playlist UUID"
    playlistUuid: ID!
  }

  """
  Input for getting the authenticated user's pinned playlists.
  """
  input GetMyPinnedPlaylistsInput {
    "Optional filter by board type"
    boardType: String
    "Optional filter by layout ID (includes playlists with null layoutId)"
    layoutId: Int
  }

  """
  Input for getting playlists containing a climb.
  """
  input GetPlaylistsForClimbInput {
    "Board type"
    boardType: String!
    "Layout ID"
    layoutId: Int!
    "Climb UUID to search for"
    climbUuid: String!
  }

  """
  Input for getting playlists containing multiple climbs (batch).
  """
  input GetPlaylistsForClimbsInput {
    "Board type"
    boardType: String!
    "Layout ID"
    layoutId: Int!
    "Climb UUIDs to search for"
    climbUuids: [String!]!
  }

  """
  Playlist membership for a single climb in a batch query.
  """
  type ClimbPlaylistMembership {
    "Climb UUID"
    climbUuid: String!
    "UUIDs of playlists containing this climb"
    playlistUuids: [ID!]!
  }

  """
  How a playlist's climbs are ordered.
  position is the playlist's own order (the default), added is when each climb
  was added to the playlist. On the FIVE_STARS, PROJECTS and MOST_REPEATED smart
  lists, which record no time a climb entered them, added is the list's own
  order, the same as position. The others rank on the grade, quality and ascents
  each row displays, or shuffle with a seed.
  """
  enum PlaylistClimbSort {
    position
    added
    difficulty
    quality
    ascents
    name
    random
  }

  """
  Sort and filters for a playlist's climbs: the Climbs list's filters, applied to
  the playlist's own climbs. Every filter narrows the playlist and never adds a
  climb to it.

  Grade, quality, ascents and benchmark filters (and the matching sorts) read
  each row's stats at the angle the row displays: on the active board's type the
  wall angle, elsewhere the angle the climb was added at, and in both cases the
  most-ascended angle when the climb has no stats at that one.

  The personal and board-shaped filters (progress, your rating, liked, followed
  authors, beta videos, tall, wide, holds, zone and onlyActiveBoard) only pass
  climbs on the active board: the specific board in specific-board mode, the
  active* fields in all-boards mode. They need its board type, layout and angle;
  without them they match nothing.
  """
  input PlaylistClimbViewInput {
    "Order of the climbs. Omitted means position (the playlist's own order)."
    sortBy: PlaylistClimbSort
    "Sort direction ('asc' or 'desc'). Omitted means the sort's natural direction: asc for position, difficulty and name, desc for added, quality and ascents."
    sortOrder: String
    "Seed for the 'random' sort; keeps OFFSET pagination stable across pages for one shuffle"
    sortSeed: String
    "Filter by climb name (partial match)"
    name: String
    "Minimum difficulty grade ID"
    minGrade: Int
    "Maximum difficulty grade ID"
    maxGrade: Int
    "Grade accuracy filter (maximum gap between the displayed grade and the average grade)"
    gradeAccuracy: String
    "Which grade minGrade and maxGrade (and the difficulty sort) read. Omitted means UPSTREAM."
    gradeSource: ClimbGradeSource
    "Key the grade filter and the difficulty sort off the climber's own grade on the active board, falling back to the crowd's grade elsewhere. (requires auth)"
    useMyGrades: Boolean
    "Minimum number of ascents"
    minAscents: Int
    "Minimum quality rating"
    minRating: Float
    "Only show benchmark climbs"
    onlyBenchmarks: Boolean
    "Filter by setter usernames"
    setter: [String!]
    "Only climbs by followed setters or followed users, on the active board. (requires auth)"
    onlyFollowedAuthors: Boolean
    "Only climbs on the active board that need its full height"
    onlyTallClimbs: Boolean
    "Only climbs on the active board that need its full width"
    onlyWideClimbs: Boolean
    "Only climbs on the active board that have a beta video"
    onlyWithBetaVideos: Boolean
    "Include single-frame climbs (boulders). Omitting both boulders and routes matches all climb types."
    boulders: Boolean
    "Include multi-frame climbs (routes). Omitting both boulders and routes matches all climb types."
    routes: Boolean
    "Only climbs with no ascents at the displayed angle"
    projectsOnly: Boolean
    "Hide climbs the user has attempted on the active board (requires auth)"
    hideAttempted: Boolean
    "Hide climbs the user has completed on the active board (requires auth)"
    hideCompleted: Boolean
    "Only climbs the user has attempted on the active board (requires auth)"
    showOnlyAttempted: Boolean
    "Only climbs the user has completed on the active board (requires auth)"
    showOnlyCompleted: Boolean
    "Hide climbs whose latest rating from the user, at the active angle, is below this many stars. 0 means no minimum. (requires auth)"
    minUserRating: Int
    "Only climbs the user has rated at the active angle (requires auth)"
    onlyRatedByMe: Boolean
    "Only climbs the user has hearted on the active board (requires auth)"
    onlyFavorited: Boolean
    "Hold filter object: { holdId: { STATE: 'include' | 'exclude' } }, matched on the active board"
    holdsFilter: JSON
    "Restrict to climbs on the active board inside this drawn zone"
    zoneBox: ZoneBoxInput
    "How the zone should match climb holds. Defaults to allHolds when omitted."
    zoneMode: ZoneMatchMode
    "Only climbs that fit the active board: its board type, layout, size and hold sets"
    onlyActiveBoard: Boolean
  }

  """
  Input for getting climbs in a playlist with full data.
  """
  input GetPlaylistClimbsInput {
    "Playlist ID"
    playlistId: ID!
    "Board name for climb lookup (omit for all-boards mode)"
    boardName: String
    "Layout ID"
    layoutId: Int
    "Size ID"
    sizeId: Int
    "Set IDs"
    setIds: String
    "Board angle"
    angle: Int
    "Active board type for grade rendering in all-boards mode (omit in specific-board mode). On-board climbs render their grade at activeAngle."
    activeBoardName: String
    "Selected wall angle to render grades at for on-active-board climbs in all-boards mode"
    activeAngle: Int
    "Active board layout in all-boards mode. Needs activeBoardName. Used by the view's active-board filters."
    activeLayoutId: Int
    "Active board size in all-boards mode. Needs activeBoardName. Used by the view's active-board filters."
    activeSizeId: Int
    "Active board's comma-separated set IDs in all-boards mode. Needs activeBoardName. Used by the view's active-board filters."
    activeSetIds: String
    "Sort and filters. Omitted means the playlist's own order with no filter."
    view: PlaylistClimbViewInput
    "Page number"
    page: Int
    "Page size"
    pageSize: Int
  }

  """
  Result of fetching playlist climbs.
  """
  type PlaylistClimbsResult {
    "List of climbs with full data"
    climbs: [Climb!]!
    "Total number of climbs matching the supplied board, layout, size, and hold-set scope and the view's filters, before pagination"
    totalCount: Int!
    "Climbs the playlist shows in this board scope with no view filter applied. Set on page 0 of a view that carries a filter; null otherwise (a sort alone, and later pages)."
    unfilteredCount: Int
    "Whether more are available"
    hasMore: Boolean!
  }

  """
  A setter of the climbs in a playlist, with how many of them they set.
  playlistSetters returns at most 200, those with the most climbs, and says
  nothing when it cut the list: search by username prefix reaches the rest.
  """
  type PlaylistSetter {
    "Setter username, exactly as a view's setter filter matches it"
    username: String!
    "How many of the playlist's climbs the viewer can see were set by them"
    climbCount: Int!
  }

  """
  Input for the setters of a playlist's climbs. Name a user playlist with
  playlistId, or a logbook smart list with smartType and userId.
  """
  input PlaylistSettersInput {
    "User playlist ID. Omit for a smart list."
    playlistId: ID
    "Smart list type, with userId: FIVE_STARS, MOST_REPEATED, PROJECTS or LIKED_CLIMBS. A recommendation is rejected."
    smartType: SmartPlaylistType
    "Whose smart list, with smartType"
    userId: ID
    "Board name. On a user playlist, the specific-board mode of playlistClimbs (omit for all boards); on a smart list, its board-type filter."
    boardName: String
    "Layout ID (user playlists only)"
    layoutId: Int
    "Size ID (user playlists only)"
    sizeId: Int
    "Set IDs (user playlists only)"
    setIds: String
    "Only setters whose username starts with this, ignoring case"
    search: String
  }

  """
  A user who has created public playlists.
  """
  type PlaylistCreator {
    "User ID"
    userId: ID!
    "Display name"
    displayName: String!
    "Avatar URL. Set by search's creators; playlistCreators with a board and layout leaves it null."
    avatarUrl: String
    "Number of public playlists"
    playlistCount: Int!
  }

  """
  A public playlist with creator information.
  """
  type DiscoverablePlaylist {
    "Database ID"
    id: ID!
    "Unique identifier"
    uuid: ID!
    "Board type"
    boardType: String!
    "Layout ID"
    layoutId: Int
    "Playlist name"
    name: String!
    "Description"
    description: String
    "Display color"
    color: String
    "Display icon"
    icon: String
    "When created"
    createdAt: String!
    "When last updated"
    updatedAt: String!
    "Number of climbs"
    climbCount: Int!
    "Creator's user ID"
    creatorId: ID!
    "Creator's display name"
    creatorName: String!
    "Who made it, with their profile picture. Open their profile with creator.userId."
    creator: PlaylistCreatorSummary!
    """
    "Saved by N": climbers other than the owner who saved it (pinned, or followed
    from an older app). The 'popular' sort orders by this number.
    """
    saveCount: Int!
    """
    The layout it is for: layoutId, else the layout most of its climbs are on
    (how Discover scopes a synced circuit). Null when neither says one layout.
    """
    primaryLayoutId: Int
    "Catalogue name of primaryLayoutId, e.g. Kilter Board Original. Null when unknown, and always for spray walls."
    layoutName: String
    "Whether this is a system-generated recommendation playlist"
    isGeneratedRecommendation: Boolean!
    """
    Which Boardsesh mix this is: 'crowd-favorites', 'hidden-gems', 'fresh' or
    'new-benchmarks' today (more may come). Null for a playlist a climber made.
    """
    generatedKind: String
    "The board angle a Boardsesh mix was picked for. Null for a playlist a climber made."
    generatedAngle: Int
    "Grade spread of the playlist's climbs. Null when none of its climbs has a grade yet."
    gradeSummary: PlaylistGradeSummary
    """
    The list's first climbs in the author's order that the viewer may see, for
    its cover art. Only published, listed climbs not hidden by moderation, on
    the playlist's board, that have holds; private spray walls and unreleased
    Quantum climbs follow the same rules as playlistClimbs. A skipped climb's
    place goes to the next one. limit is clamped to 1-3. Empty when there is
    nothing to draw, or when the lookup fails.
    """
    coverClimbs(limit: Int = 1): [PlaylistCoverClimb!]!
  }

  """
  The grade spread of a playlist's climbs. Every value is a difficulty id on the
  playlist board's grade scale (the same ids SearchClimbs' minGrade/maxGrade take),
  from ROUND(display_difficulty) at each climb's playlist angle. A climb saved
  without an angle (synced circuits) is graded at its most-repeated angle.
  Refreshed when climbs are added or removed, and daily for grade drift.
  """
  type PlaylistGradeSummary {
    "Climbs that have a grade; the values below cover only these"
    gradedClimbCount: Int!
    "Easiest graded climb"
    minDifficulty: Int!
    "10th percentile: the low end of the band cards show and the grade filter checks"
    p10Difficulty: Int!
    "Median grade"
    medianDifficulty: Int!
    "90th percentile: the high end of the band cards show and the grade filter checks"
    p90Difficulty: Int!
    "Hardest graded climb"
    maxDifficulty: Int!
  }

  """
  Input for discovering public playlists.
  """
  input DiscoverPlaylistsInput {
    "Board type (optional — omit to discover across all boards)"
    boardType: String
    "Layout ID (optional — omit to discover across all layouts)"
    layoutId: Int
    """
    Board size ID for generated recommendation filters. With generatedRecommendation:
    true, boardType and layoutId, a new-benchmarks list counts only the climbs that
    fit this size, and drops out when none does.
    """
    sizeId: Int
    "Board angle for generated recommendation filters"
    angle: Int
    "Filter by name (partial match)"
    name: String
    "Filter by creator IDs"
    creatorIds: [ID!]
    "Exclude these creators. The viewer's own playlists, for a discovery surface."
    excludeCreatorIds: [ID!]
    "Only playlists with at least this many climbs"
    minClimbs: Int
    "Only playlists with at most this many climbs. A 600-climb list is an export, not a playlist."
    maxClimbs: Int
    "Filter by generated recommendation status"
    generatedRecommendation: Boolean
    """
    Only Boardsesh mixes of this kind: 'crowd-favorites', 'hidden-gems', 'fresh' or
    'new-benchmarks', the same slug DiscoverablePlaylist.generatedKind returns. Read
    from the stored key, not the list's name. Any other value is a validation error,
    and so is combining it with generatedRecommendation: false.
    """
    generatedKind: String
    """
    Leave out Boardsesh mixes of these kinds (same slugs as generatedKind); a
    climber's playlist is never left out by it. Any other value is a validation error.
    """
    excludeGeneratedKinds: [String!]
    """
    Only playlists whose grade band starts at or above this difficulty id: the
    10th-percentile grade is >= minGrade, so one easy warm-up does not let a hard
    list in. A playlist with no graded climb is left out whenever a grade bound is set.
    """
    minGrade: Int
    """
    Only playlists whose grade band ends at or below this difficulty id: the
    90th-percentile grade is <= maxGrade, so one outlier V10 does not keep a V3
    list out of a V3-V5 search.
    """
    maxGrade: Int
    """
    Only playlists by climbers the signed-in viewer follows. Resolved on the server
    from the viewer's follows. Signed out, the result is empty.
    """
    followedOnly: Boolean
    "Sort by: 'recent' (default) or 'popular' (saveCount, then size)"
    sortBy: String
    "Page number"
    page: Int
    "Page size"
    pageSize: Int
  }

  """
  Result of playlist discovery.
  """
  type DiscoverPlaylistsResult {
    "List of playlists"
    playlists: [DiscoverablePlaylist!]!
    "Total count"
    totalCount: Int!
    "Whether more are available"
    hasMore: Boolean!
  }

  """
  Input for searching playlists globally.
  """
  input SearchPlaylistsInput {
    "Search query"
    query: String!
    "Optional board type filter"
    boardType: String
    "Optional layout filter, with boardType. Same layout rule as discoverPlaylists."
    layoutId: Int
    "Rank playlists on this board type first without filtering the others out"
    preferBoardType: String
    "With preferBoardType: rank this layout above the rest of the board type"
    preferLayoutId: Int
    """
    true: only Boardsesh mixes. false: only playlists climbers made. Omit or null
    for both. totalCount counts the same rows.
    """
    generatedRecommendation: Boolean
    "Max results to return"
    limit: Int
    "Offset for pagination"
    offset: Int
  }

  """
  Result of global playlist search.
  """
  type SearchPlaylistsResult {
    "List of playlists"
    playlists: [DiscoverablePlaylist!]!
    "Total count"
    totalCount: Int!
    "Whether more are available"
    hasMore: Boolean!
    """
    Climbers whose name matches the query and who made public playlists, most
    playlists first (on preferBoardType first, when given), at most 10. Counted
    on boardType when it is set. Empty on later pages (offset > 0).
    """
    creators: [PlaylistCreator!]!
  }

  """
  Input for getting playlist creators.
  """
  input GetPlaylistCreatorsInput {
    "Board type. Omit for creators on every board."
    boardType: String
    "Layout ID, with boardType. Omit for every layout."
    layoutId: Int
    "Search query for autocomplete"
    searchQuery: String
  }

  """
  Input for playlistScopeCounts.
  """
  input PlaylistScopeCountsInput {
    "The active board type"
    boardType: String!
    "The active layout. Omit and layoutCount is 0, every layout is listed in otherLayouts."
    layoutId: Int
  }

  """
  How many community playlists Discover has at each width. Counted like the
  community shelves: public, at least one climb, not generated, visible to the
  viewer, and not the viewer's own.
  """
  type PlaylistScopeCounts {
    boardType: String!
    layoutId: Int
    "On this layout (by the same layout rule as discoverPlaylists)"
    layoutCount: Int!
    "On every layout of this board type, including playlists on no single layout"
    boardTypeCount: Int!
    "On every board"
    allBoardsCount: Int!
    "Each other layout of this board type with at least one, most first. Always empty for spray walls."
    otherLayouts: [PlaylistLayoutCount!]!
  }

  """
  Community playlists on one layout.
  """
  type PlaylistLayoutCount {
    layoutId: Int!
    "Catalogue name, e.g. MoonBoard 2016. Null when unknown."
    layoutName: String
    count: Int!
  }

  """
  Input for getting user's favorite climbs with full data.
  """
  input GetUserFavoriteClimbsInput {
    "Board type"
    boardName: String!
    "Layout ID"
    layoutId: Int!
    "Size ID"
    sizeId: Int!
    "Set IDs"
    setIds: String!
    "Board angle"
    angle: Int!
    "Page number"
    page: Int
    "Page size"
    pageSize: Int
  }

  # ============================================
  # Smart (computed) Playlist Types
  # ============================================

  """
  A computed playlist generated from a user's logbook or favourites, or a
  recommendation computed from the catalog for the user's board.
  CREATED_CLIMBS is the owner's published work, including linked setter
  accounts, and is private to that owner. It supports board geometry scoping
  for playback but does not accept a sort/filter view.

  Logbook-derived:
  - FIVE_STARS: climbs the user has rated 5/5
  - MOST_REPEATED: climbs the user has logged the most attempts on
  - PROJECTS: climbs with the most attempts that have never been sent
  - LIKED_CLIMBS: climbs the user has favourited

  Recommendations (ranked within climbs that fit the user's biggest board,
  excluding ones they've already sent):
  - RECOMMENDED_CROWD_FAVORITES: proven classics for the board (ascents × rating)
  - RECOMMENDED_HIDDEN_GEMS: highly rated but low-ascent climbs
  - RECOMMENDED_AT_LEVEL: climbs near the user's grade band
  - RECOMMENDED_FRESH: recently set climbs, weighted toward popular setters
  """
  enum SmartPlaylistType {
    FIVE_STARS
    MOST_REPEATED
    PROJECTS
    LIKED_CLIMBS
    CREATED_CLIMBS
    RECOMMENDED_CROWD_FAVORITES
    RECOMMENDED_HIDDEN_GEMS
    RECOMMENDED_AT_LEVEL
    RECOMMENDED_FRESH
  }

  """
  Metadata about a smart playlist (the user it belongs to + counts).
  """
  type SmartPlaylistMeta {
    "Smart playlist type"
    type: SmartPlaylistType!
    "User the playlist was generated for"
    userId: ID!
    "Display name of the user"
    userName: String!
    "Avatar URL of the user (or null)"
    userAvatar: String
    "Total number of climbs in the playlist. Under a view, read it from page 0: there it is the climbs the list shows with no view filter applied; a later page of a filtering view carries the filtered count."
    climbCount: Int!
  }

  """
  Result of a smart playlist query.
  """
  type SmartPlaylistResult {
    "Playlist metadata"
    meta: SmartPlaylistMeta!
    "Page of climbs with full data"
    climbs: [Climb!]!
    "Total number of climbs. Under a view, the climbs that match its filters."
    totalCount: Int!
    "Climbs the playlist shows with no view filter applied. Set on page 0 of a view that carries a filter; null otherwise (a sort alone, and later pages)."
    unfilteredCount: Int
    "Whether more pages are available"
    hasMore: Boolean!
  }

  """
  Input for fetching a smart playlist.
  """
  input GetSmartPlaylistInput {
    "Smart playlist type"
    type: SmartPlaylistType!
    "User whose logbook (or board) to compute from"
    userId: ID!
    "Filter to a board type (optional)"
    boardName: String
    "Recommendation: the specific owned board (uuid) to recommend for"
    boardUuid: String
    "Recommendation board-size override (the size the user is browsing)"
    sizeId: Int
    "Recommendation board-angle override"
    angle: Int
    "Active board type, for the view's active-board filters. Needs activeAngle."
    activeBoardName: String
    "Active board's wall angle, for the view's active-board filters. Needs activeBoardName."
    activeAngle: Int
    "Active board layout, for the view's active-board filters. Needs activeBoardName."
    activeLayoutId: Int
    "Active board size, for the view's active-board filters. Needs activeBoardName."
    activeSizeId: Int
    "Active board's comma-separated set IDs, for the view's active-board filters. Needs activeBoardName."
    activeSetIds: String
    """
    Sort and filters, on the logbook lists only (FIVE_STARS, MOST_REPEATED,
    PROJECTS, LIKED_CLIMBS). The RECOMMENDED_* lists are already ranked for the
    climber and reject a view with BAD_USER_INPUT. Omitted means the list's own
    order with no filter. The position sort is the list's own order: latest
    five-star climb first, most attempts first, or most recently liked first.
    added is when the climb entered the list where the list records it (the like,
    on LIKED_CLIMBS), and the list's own order elsewhere. Grades and stats read
    the angle each row displays: activeAngle on activeBoardName's board type,
    else the most-ascended angle (the lower angle on a tie).
    """
    view: PlaylistClimbViewInput
    "Page number"
    page: Int
    "Page size"
    pageSize: Int
  }

  """
  Climb count for a single smart playlist type (used to render library cards).
  """
  type SmartPlaylistCount {
    "Smart playlist type"
    type: SmartPlaylistType!
    "Number of climbs the smart playlist would contain"
    count: Int!
    "CREATED_CLIMBS only: the owner's drafts on every board, the Drafts side of My climbs. Null on every other type."
    draftCount: Int
  }
`;

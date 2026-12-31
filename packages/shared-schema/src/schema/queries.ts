export const queriesTypeDefs = /* GraphQL */ `
  """
  Root query type for all read operations.
  """
  type Query {
    cncComputation(id: ID!): CncComputation

    "Compatible saved and recent physical boards for a tick owned by the viewer."
    tickBoardOptions(tickUuid: ID!, limit: Int, offset: Int): TickBoardOptions!
    """
    Get details of a specific session by ID.
    Returns null if session doesn't exist.
    """
    session(sessionId: ID!): Session

    """
    Get buffered events since a sequence number for delta sync.
    Used to catch up after reconnection without full state transfer.
    """
    eventsReplay(sessionId: ID!, sinceSequence: Int!): EventsReplayResponse!

    """
    Find discoverable sessions near a GPS location.
    Default radius is 1000 meters.
    """
    nearbySessions(latitude: Float!, longitude: Float!, radiusMeters: Float): [DiscoverableSession!]!

    """
    Get current user's recently joined sessions.
    Requires authentication.
    """
    mySessions: [DiscoverableSession!]!

    """
    Sessions climbing right now that the viewer has a reason to care about:
    started or joined by someone they follow, on a board they follow, on
    \`boardUuid\` when given, or their own. Private sessions only appear to the
    people in them. Viewer's own sessions first, then sessions with followed
    climbers, then bigger crews, then most recent. Requires authentication.
    \`limit\` defaults to 10, max 20.
    """
    followedLiveSessions(boardUuid: ID, limit: Int): [LiveSession!]!

    """
    Sessions climbing right now on one board. Same access rule as
    \`boardHistory\`. The board id alone is the no-link reading (ids can be
    counted); pass \`boardUuid\` to open an Unlisted board and to have it named
    on its sessions. Anonymous callers only see public sessions;
    followed-climber reasons need authentication.
    """
    boardLiveSessions(
      boardId: Int!
      "The board's uuid, its link. The numeric id alone is countable, so without this an Unlisted board reads as NOT_FOUND."
      boardUuid: ID
    ): [LiveSession!]!

    """
    Get a session summary (stats, grade distribution, participants).
    Available for ended sessions or active sessions with ticks.
    """
    sessionSummary(sessionId: ID!): SessionSummary

    """
    Get viewer-specific session data for an Apple Health workout export.
    Requires authentication and returns only the requesting user's ticks.
    """
    sessionHealthExport(sessionId: ID!): SessionHealthExport

    """
    Lightweight, presence-independent lifecycle check for a session.
    Reads the durable session row (not live Redis presence), so it tells an
    ended session apart from one that is merely empty. Returns null when the
    session does not exist. Clients use this on cold start to decide whether
    to restore or drop a persisted session id.
    """
    sessionStatus(sessionId: ID!): SessionStatus

    """
    Geometry of an accessible session's current board, including when its live
    roster is empty. Returns null when the target cannot be disclosed or resolved.
    """
    sessionRestoreBoardPath(sessionId: ID!): String

    # ============================================
    # Board Configuration Queries
    # ============================================

    """
    Get all difficulty grades for a board type.
    """
    grades(boardName: String!): [Grade!]!

    """
    Get available angles for a board layout.
    """
    angles(boardName: String!, layoutId: Int!): [Angle!]!

    # ============================================
    # Climb Queries
    # ============================================

    """
    Search climbs with filtering, sorting, and pagination.
    Supports filtering by difficulty, setter, holds, and more.
    """
    searchClimbs(input: ClimbSearchInput!): ClimbSearchResult!

    """
    Check whether MoonBoard climbs with exact hold-role selections already exist.
    Returns one result per submitted candidate.
    """
    checkMoonBoardClimbDuplicates(input: CheckMoonBoardClimbDuplicatesInput!): [MoonBoardClimbDuplicateMatch!]!

    """
    Find climbs on the same board+layout with at least \`threshold\` Jaccard
    similarity over hold positions (hold_id only, state-agnostic). Used by:
    - The playview drawer's "Similar climbs" section at threshold 0.5 —
      empirically the floor where matches feel related rather than
      coincidentally co-located on the wall.
    - The create-climb duplicate UX at threshold 1.0, which filters to
      true position-exact matches.
    The duplicate-publish gate uses state-aware (hold_id, hold_state)
    matching separately — see findExactDuplicateMatch.
    Admins get the live query. Everyone else reads the nightly precomputed
    index (top 25 per climb at 0.5 and above), and a frames-only lookup
    (no climbUuid) is admin-only. See docs/data/similar-climbs.md.
    """
    similarClimbs(input: SimilarClimbsInput!): [SimilarClimb!]!
    publicClimbRelatedContent(input: PublicClimbRelatedContentInput!): PublicClimbRelatedContent!

    """
    Per-hold usage over the climbs a search matches (the hold heatmap). Admin
    only: every other climber gets the same aggregate on device from the
    downloaded board, so this live path never serves the public.
    """
    holdHeatmap(input: ClimbSearchInput!): [HoldStat!]!

    """
    Get a single climb by its UUID.
    """
    climb(
      boardName: String!
      layoutId: Int!
      sizeId: Int!
      setIds: String!
      angle: Int!
      climbUuid: ID!
      sprayWallUuid: String
    ): Climb

    """
    Setter usernames with climb counts for the given board, optionally filtered by username substring.
    Powers the setter filter autocomplete.
    """
    setterStats(input: SetterStatsInput!): [SetterStat!]!

    """
    Current statistics for a climb, one entry per angle it has been sent at.
    Despite the name this is no longer a time series; prefer climbStatsForAngles.
    """
    climbStatsHistory(boardName: String!, climbUuid: ID!): [ClimbStatsHistoryEntry!]!

    """
    Get current per-angle statistics for a climb from the live stats table.
    Returns one entry for each angle the climb has been logged at.
    """
    climbStatsForAngles(boardName: String!, climbUuid: ID!): [ClimbStatsForAngle!]!

    """
    Get current per-angle statistics for 1-50 climbs in one primary-database
    read. Requires authentication. Duplicate UUIDs are folded before querying.
    """
    climbStatsForClimbs(boardName: String!, climbUuids: [ID!]!): [ClimbStatsForClimb!]!

    """
    Get the Boardsesh grade for a climb at a specific angle. When that angle
    has no ascents, the climb's other angles are projected onto it and the
    result comes back tiered cross_angle_estimate — or, on MoonBoard, tiered
    moonboard_angle_estimate (transposed from the board's other fixed angle)
    or moonboard_wide_angle_estimate (borrowed from another board's
    angle-effect shape, at a moonboard-wide-angles flag angle). Returns null
    when none of those exist (too few ascents, or fewer than two other
    ascent-backed angles to project from).
    """
    boardseshGrade(boardName: String!, climbUuid: String!, angle: Int!): BoardseshGrade

    """
    Get the Boardsesh grade for a climb at every angle, ordered by angle
    ascending: the computed grades, plus a cross_angle_estimate for each board
    angle nobody has climbed (moonboard_angle_estimate or
    moonboard_wide_angle_estimate on MoonBoard). Empty when the climb has no
    grades at all (e.g. too few ascents).
    """
    boardseshGradesForAngles(boardName: String!, climbUuid: String!): [BoardseshGradeForAngle!]!

    # ============================================
    # User Management Queries (require auth)
    # ============================================

    """
    Immutable identity admitted from this request's presented credential.
    Returns UNAUTHENTICATED when the credential cannot authorize the request.
    Authority failures return SERVICE_UNAVAILABLE instead of an identity.
    """
    authenticatedUserId: ID!

    """
    Get the currently authenticated user's profile.
    Returns null if not authenticated.
    """
    profile: UserProfile

    """
    Get info needed before account deletion (published climb count).
    Requires authentication.
    """
    deleteAccountInfo: DeleteAccountInfo!

    """
    Get status of all stored Aurora credentials.
    Requires authentication.
    """
    auroraCredentials: [AuroraCredentialStatus!]!

    """
    Get Aurora credential for a specific board type.
    Includes token if available. Requires authentication.
    """
    auroraCredential(boardType: String!): AuroraCredential

    # ============================================
    # Favorites Queries
    # ============================================

    """
    Check which climbs from a list are favorited by the current user.
    Returns array of favorited climb UUIDs.
    """
    favorites(boardName: String, climbUuids: [String!]!, angle: Int): [String!]!

    """
    Get count of favorited climbs per board for the current user.
    Requires authentication.
    """
    userFavoritesCounts: [FavoritesCount!]!

    """
    Get board names where the current user has playlists or favorites.
    Requires authentication.
    """
    userActiveBoards: [String!]!

    """
    Get user's favorite climbs with full climb data.
    Requires authentication.
    """
    userFavoriteClimbs(input: GetUserFavoriteClimbsInput!): PlaylistClimbsResult!

    # ============================================
    # Ticks Queries (require auth)
    # ============================================

    """
    Get current user's ticks (recorded climb attempts).
    Requires authentication.
    """
    ticks(input: GetTicksInput!): [Tick!]!

    """
    Legacy chart read. Use profileSummary for charts or userTicksPage for history.
    """
    userTicks(userId: ID!, boardType: String!): [Tick!]! @deprecated(reason: "Use userTicksPage or profileSummary")

    """
    Per-board-type tick counts for a user, as a single grouped aggregate.
    Lets the home feed infer a default board without fetching every tick per
    board type (avoids one userTicks request per board on cold load).
    """
    userTickCountsByBoard(userId: ID!): [BoardTickCount!]!

    """
    Get public ascent activity feed for a user.
    Includes enriched climb data for display.
    """
    userAscentsFeed(userId: ID!, input: AscentFeedInput): AscentFeedResult!

    """
    Setters of the climbs a user has logged, most-logged first. Uses the same
    visibility rules as userAscentsFeed. Powers the logbook setter filter.
    """
    userLoggedSetters(userId: ID!, input: UserLoggedSettersInput): [LoggedSetter!]!

    """
    Suggest the user's logged ascents that a shared reel caption is about, by
    matching the caption against their whole logbook's climb names. Returns full
    ascent rows (with board art) for the matched climbs, strongest match first.
    Powers the mobile share-beta picker.
    """
    userAscentCaptionMatches(userId: ID!, caption: String!): [AscentFeedItem!]!

    """
    Get public ascent feed grouped by climb and day.
    Useful for summary displays.
    """
    userGroupedAscentsFeed(userId: ID!, input: AscentFeedInput): GroupedAscentFeedResult!

    """
    Get profile statistics with distinct climb counts per grade.
    """
    userProfileStats(userId: ID!): ProfileStats!

    """
    Get a user's percentile ranking based on distinct climbs ascended.
    """
    userClimbPercentile(userId: ID!): UserClimbPercentile!

    # ============================================
    # Playlist Queries (require auth)
    # ============================================

    """
    Get current user's playlists for a board+layout.
    Requires authentication.
    """
    userPlaylists(input: GetUserPlaylistsInput!): [Playlist!]!

    """
    Get all current user's playlists across boards/layouts, paginated.
    Optional boardType/layoutId filter. Requires authentication.
    source picks owned (default), saved, or both; saved ones come from every
    board unless a filter is given, and otherBoardsCount says how many the
    filter left out.
    """
    allUserPlaylists(input: GetAllUserPlaylistsInput!): AllUserPlaylistsResult!

    """
    Get the authenticated user's pinned playlists, ordered by most recently pinned.
    Capped server-side (small grid surface). Requires authentication.
    """
    myPinnedPlaylists(input: GetMyPinnedPlaylistsInput!): [Playlist!]!

    """
    Get a specific playlist by ID.
    Checks ownership/access permissions.
    """
    playlist(playlistId: ID!): Playlist

    """
    Get IDs of playlists that contain a specific climb.
    """
    playlistsForClimb(input: GetPlaylistsForClimbInput!): [ID!]!

    """
    Get playlist memberships for multiple climbs in a single request.
    """
    playlistsForClimbs(input: GetPlaylistsForClimbsInput!): [ClimbPlaylistMembership!]!

    """
    Get climbs in a playlist with full climb data.
    """
    playlistClimbs(input: GetPlaylistClimbsInput!): PlaylistClimbsResult!

    """
    Setters of the climbs in a playlist, or a logbook smart list, that the viewer
    can see: the same climbs as playlistClimbs or smartPlaylist without a view.
    Most climbs first, then by username. Capped at the 200 with the most climbs,
    with no sign that the list was cut; search by username prefix reaches the
    rest. Powers the setter picker in a playlist's filter sheet.
    """
    playlistSetters(input: PlaylistSettersInput!): [PlaylistSetter!]!

    # ============================================
    # Playlist Discovery Queries (no auth required)
    # ============================================

    """
    Discover public playlists with at least 1 climb.
    """
    discoverPlaylists(input: DiscoverPlaylistsInput!): DiscoverPlaylistsResult!

    """
    A climber's public playlists from every board, for their profile and
    "More by". The same playlists Discover would show under creatorIds: only
    public ones with at least one climb, and none from a private account the
    viewer may not see.
    """
    userPublicPlaylists(input: UserPublicPlaylistsInput!): DiscoverPlaylistsResult!

    """
    How many community playlists Discover has for this layout, this board type,
    every board, and each other layout of the board type. No auth required.
    """
    playlistScopeCounts(input: PlaylistScopeCountsInput!): PlaylistScopeCounts!

    """
    Search public playlists globally by name. Filter with boardType/layoutId and
    generatedRecommendation. Order: how well the name matches (the whole name,
    then its start, then the start of a word, then anywhere), then playlists
    climbers made before Boardsesh mixes, then preferLayoutId, then the rest of
    preferBoardType, then most saved. creators lists matching climbers.
    """
    searchPlaylists(input: SearchPlaylistsInput!): SearchPlaylistsResult!

    """
    Get playlist creators for autocomplete suggestions.
    """
    playlistCreators(input: GetPlaylistCreatorsInput!): [PlaylistCreator!]!

    """
    Get a smart (computed) playlist for a user — five-stars, most-repeated, or projects.
    Public — no authentication required.
    """
    smartPlaylist(input: GetSmartPlaylistInput!): SmartPlaylistResult!

    """
    Get climb counts for the current user's smart playlists.
    RECOMMENDED_* counts are for boardUuid, or left out when it can't be used. sizeId (one of its sizes) and angle only count with it.
    Requires authentication.
    """
    mySmartPlaylistCounts(boardUuid: String, sizeId: Int, angle: Int): [SmartPlaylistCount!]!

    # ============================================
    # ESP32 Controller Queries (require auth)
    # ============================================

    # Get current user's registered controllers
    myControllers: [ControllerInfo!]!
    "Read a gym's device configuration using a registered gym owner/admin's controller API key."
    controllerGymManifest(gymRef: String!): ControllerGymManifest!
    """
    The boards the controller API key's owner owns (home boards and spray walls,
    deleted and archived ones left out), so a wall device can let its owner pick
    one. Requires a WebSocket connected with \`connectionParams.controllerApiKey\`;
    without one it fails UNAUTHENTICATED, signed in or not.
    """
    controllerBoards: [ControllerBoard!]!

    # ============================================
    # Social / Follow Queries
    # ============================================

    """
    Get followers of a user.
    """
    followers(input: FollowListInput!): FollowConnection!

    """
    Get users that a user is following.
    """
    following(input: FollowListInput!): FollowConnection!

    """
    Check if the current user follows a specific user.
    Requires authentication.
    """
    isFollowing(userId: ID!): Boolean!

    """
    Get a public user profile by ID.
    """
    publicProfile(userId: ID!): PublicUserProfile

    """
    Search for users by name or email.
    """
    searchUsers(input: SearchUsersInput!): UserSearchConnection!

    """
    Search for users and setters by name.
    Returns unified results with both Boardsesh users and climb setters.
    """
    searchUsersAndSetters(input: SearchUsersInput!): UnifiedSearchConnection!

    """
    Get a setter profile by username.
    """
    setterProfile(input: SetterProfileInput!): SetterProfile

    """
    Photos for setter names on one board, for the Discover setter row. Ask the
    network, not the device: setterStats answers from the device once a board
    is downloaded, and has no photos.

    Each name resolves to its Boardsesh account the way setterProfile names it,
    on this board only: the account that set the name's published climbs, else
    a linked board login the caller may see. A private account linked by its
    login alone stays hidden from callers who may not see its activity.

    Only names whose account has a photo get an entry, in request order; every
    other name, unknown ones included, is left out, so a missing name means
    "draw the monogram". Names match exactly as setterStats returns them (case
    matters) and repeats are answered once. At most 24 names: a longer list is
    rejected, not truncated. Rate-limited per caller.
    """
    setterAvatars(boardType: String!, usernames: [String!]!): [SetterAvatar!]!

    """
    Get climbs created by a setter.
    """
    setterClimbs(input: SetterClimbsInput!): SetterClimbsConnection!

    """
    Get climbs created by a setter with full Climb data (for thumbnails).
    Supports multi-board mode when boardType is omitted.
    """
    setterClimbsFull(input: SetterClimbsFullInput!): PlaylistClimbsResult!

    """
    Get all non-draft climbs created by a user.
    Includes both directly created climbs and Aurora-imported climbs linked via board credentials.
    """
    userClimbs(input: UserClimbsInput!): PlaylistClimbsResult!

    """
    The signed-in user's draft climbs on every board, the Drafts side of My climbs.
    Requires authentication.
    """
    myDraftClimbCount: Int!

    """
    Get activity feed of ascents from followed users.
    Requires authentication.
    Deprecated: Use activityFeed instead.
    """
    followingAscentsFeed(input: FollowingAscentsFeedInput): FollowingAscentsFeedResult!
      @deprecated(reason: "Use activityFeed query instead")

    """
    Logs from followed users on a specific climb: the 100 newest, plus
    counts that cover all of them. A spray climb the caller cannot see
    answers like a climb nobody logged. Requires authentication.
    """
    followingClimbAscents(input: FollowingClimbAscentsInput!): FollowingClimbAscentsResult!

    """
    Signed-in readers see relevant logs on a climb, newest first. Guests
    get an empty page without a count. A private wall the caller cannot
    access answers like a climb nobody logged.
    """
    climbLogs(input: ClimbLogsInput!): ClimbLogsResult!

    """
    Get global activity feed of all recent ascents.
    No authentication required.
    Deprecated: Use trendingFeed instead.
    """
    globalAscentsFeed(input: FollowingAscentsFeedInput): FollowingAscentsFeedResult!
      @deprecated(reason: "Use trendingFeed query instead")

    """
    Get materialized activity feed for the authenticated user.
    Requires authentication.
    """
    activityFeed(input: ActivityFeedInput): ActivityFeedResult!
    "Complete followed-author snapshot for the authenticated viewer."
    followedAuthors: FollowedAuthors!
    "Sessions and the last 30 days of published climbs from followed authors."
    crewFeed(input: CrewFeedInput): CrewFeedResult!

    """
    Get trending feed of recent activity (public, no auth required).
    """
    trendingFeed(input: ActivityFeedInput): ActivityFeedResult!

    """
    Get session-grouped activity feed (public, no auth required).
    Groups ticks by explicitly-created sessions.
    """
    sessionGroupedFeed(input: ActivityFeedInput): SessionFeedResult!

    """
    Get full detail for a single explicitly-created session.
    """
    sessionDetail(sessionId: ID!): SessionDetail

    """
    Get a feed of newly created climbs for a board type and layout.
    """
    newClimbFeed(input: NewClimbFeedInput!): NewClimbFeedResult!

    """
    Backfill the recent "now on the wall" history for a board (last ~50, 1
    week window, checked against server time) from the Redis FIFO. Used by late joiners
    before the live \`boardNowPlaying\` subscription takes over.
    """
    boardRecentClimbs(
      boardId: Int!
      "The board's uuid, its link. The numeric id alone is countable, so without this an Unlisted board reads as NOT_FOUND."
      boardUuid: ID
    ): [BoardPresenceClimb!]!
    "Merged native and imported displays from the last seven days, used to infer the current climb by display time."
    boardRecentHistory(
      boardId: Int!
      "The board's uuid, its link. The numeric id alone is countable, so without this an Unlisted board reads as NOT_FOUND."
      boardUuid: ID
      "Opt in to Aurora history; older clients only understand native and Kilter displays."
      includeAurora: Boolean = false
    ): [BoardPresenceClimb!]!
    "Public catalog grades for up to 50 climbs on this wall, at the viewer's selected angle."
    boardPresenceClimbGrades(boardId: Int!, boardUuid: ID, angle: Int!, climbUuids: [ID!]!): [BoardPresenceClimbGrade!]!
    "Last seven days of chronological display history with an opaque, board-scoped cursor. Expired cursors return an empty final page."
    boardHistoryPage(
      boardId: Int!
      "The board's uuid, its link. The numeric id alone is countable, so without this an Unlisted board reads as NOT_FOUND."
      boardUuid: ID
      limit: Int
      before: String
      "Opt in to Aurora history; older clients only understand native and Kilter displays."
      includeAurora: Boolean = false
    ): BoardHistoryPage!

    """
    Last seven days of native displays pushed to a board, newest-first by \`seq\`. For keyset
    paging pass the \`seq\` of the last item from the previous page as
    \`before\` (not \`sentAt\`) — \`seq\` is unique and monotonic per board, so
    paging never repeats or skips even when several sends share a \`sentAt\`
    second. A non-integer \`before\` is rejected with BAD_USER_INPUT. \`limit\`
    is capped at 100. The rolling server-time window applies before pagination;
    older rows remain stored but cannot be paged through here. Access follows the board's
    policy: the board id alone is the no-link reading, \`boardUuid\` adds the
    link. A board the caller may not read is masked as NOT_FOUND.
    """
    boardHistory(
      boardId: Int!
      "The board's uuid, its link. The numeric id alone is countable, so without this an Unlisted board reads as NOT_FOUND."
      boardUuid: ID
      limit: Int
      before: String
    ): [BoardPresenceClimb!]!

    """
    The five most recent distinct climbers to send or flash a climb at the
    displayed angle on this physical board, newest sender first. Canonical and
    aliased climb UUIDs share one sender list. Same board access rule as
    \`boardHistory\`; a board the caller may not read is masked as NOT_FOUND.
    """
    boardClimbRecentSenders(
      boardId: Int!
      "The board's uuid, its link. The numeric id alone is countable, so without this an Unlisted board reads as NOT_FOUND."
      boardUuid: ID
      climbUuid: String!
      angle: Int!
    ): [BoardClimbRecentSender!]!

    """
    Lightweight stats for a board's wall feed — durable counts derived from
    \`boardsesh_ticks\` stamped with this board_id, plus the live window.
    Same board access rule as \`boardHistory\`; a board the caller may not
    read is masked as NOT_FOUND.
    """
    boardPresenceStats(
      boardId: Int!
      "The board's uuid, its link. The numeric id alone is countable, so without this an Unlisted board reads as NOT_FOUND."
      boardUuid: ID
    ): BoardPresenceStats!

    """
    The board's current connection holder — who's connected and writing right now
    (the most recent confirmed sender), or null when the board is free. For
    late-joiner initial state before the \`boardNowPlaying\` /
    \`BoardConnectionChanged\` stream warms up. Anonymous holders carry null
    user/name/avatar (clients render a "?").
    """
    boardConnection(
      boardId: Int!
      "The board's uuid, its link. The numeric id alone is countable, so without this an Unlisted board reads as NOT_FOUND."
      boardUuid: ID
    ): BoardConnectionHolder

    """
    Latest confirmed QuantumBoard layer roster. Returns null until a compatible
    controller reports readback. Controller identities are never exposed.
    """
    boardLayers(boardId: Int!, boardUuid: ID): BoardLayersSnapshot

    """
    Redacted "Up next" snapshot of the party-session queue bound to a shared
    board, for anonymous public displays (gym kiosks). Auth-optional; a board
    the caller may not read is NOT_FOUND (same existence hiding as
    \`boardNowPlaying\`, including the \`boardUuid\` rule).

    Double privacy gate — returns null unless BOTH hold:
    1. the board is readable by a signed-out holder of its link (Public or
       Unlisted, or system-shared), and
    2. the bound session is \`isPublic: true\` and still active.

    Gate 2 deliberately widens \`board_sessions.is_public\` from "appears in
    discovery" to "queue observable on public displays" (documented product
    decision). Also null when no session is bound to the board. The bound
    session resolves from the live board→session binding stamped by
    \`reportBoardClimb\` (12h TTL), falling back to the newest active public
    \`board_sessions\` row for the board when the binding is absent or points
    at an ended session (a stale binding — bindings are never cleared on
    session end). A binding pointing at an ACTIVE private session returns
    null outright, never another session's queue. Items are redacted to
    climb-catalog fields only — never who added or ticked them.
    """
    boardQueuePreview(
      boardId: Int!
      "The board's uuid, its link. The numeric id alone is countable, so without this an Unlisted board reads as NOT_FOUND."
      boardUuid: ID
    ): BoardQueuePreview

    """
    Get the current user's new climb subscriptions.
    Requires authentication.
    """
    myNewClimbSubscriptions: [NewClimbSubscription!]!

    # ============================================
    # Board Entity Queries
    # ============================================

    """
    Get a board by UUID.
    """
    board(boardUuid: ID!): UserBoard

    """
    Get a board by slug (for URL routing).

    wallUuid is a spray wall's share-link capability (the ?wall= param). When it
    matches the uuid of the wall the slug resolved to, an UNLISTED wall opens for
    any caller, the same as sprayWall(uuid). It never opens a private or
    admin-hidden wall, a mismatch is ignored, and it does nothing on other boards.
    """
    boardBySlug(slug: String!, wallUuid: ID): UserBoard

    """
    Look up boards by controller serial numbers.
    Searches all boards (including unlisted/non-public).
    Capped at 20 serials per request — exceeding this throws a validation
    error rather than silently truncating, so callers must cap on their end.

    \`boardType\` is the type advertised in the BLE device name
    (\`Tension Board#12345@3\`). Aurora runs a separate serial sequence per board
    app, so the same serial exists on a Kilter and a Tension controller; pass it
    to keep the lookup on the hardware in front of the climber. Optional for
    backward compatibility with already-shipped clients.
    """
    boardsBySerialNumbers(serialNumbers: [String!]!, boardType: String): [UserBoard!]!
    "Correlate radio-observed serials with readable candidates without exposing stored owner-only serial fields."
    observedBoardSerialMatches(input: [ObservedBoardSerialInput!]!): [ObservedBoardSerialMatch!]!

    """
    Recorded board configurations for the current user keyed by controller serial.
    Used as a fallback when boardsBySerialNumbers returns nothing for a serial,
    and to detect connect-time config mismatches. Requires authentication.
    """
    myBoardSerialConfigs(serialNumbers: [String!]!): [BoardSerialConfig!]!

    """
    Get current user's boards.
    Requires authentication.
    """
    myBoards(input: MyBoardsInput): UserBoardConnection!

    """
    Home boards owned by the viewer's friends, for "A friend's board": friends
    are people who follow each other, and a one-way follow lists nothing.
    Public and Followers boards are listed and open; Unlisted boards when their
    owner turned on "Show to friends" (listedToFollowers) or the viewer already
    holds them; Invite-only boards when the owner turned the switch on (CAN_CLIMB
    with an approved grant, otherwise CAN_REQUEST or REQUESTED). With privacy
    controls off only boards the viewer can open are listed. Only-me boards, gym
    boards, spray walls, the viewer's own boards and boards already in their
    Your boards are left out. Boards the viewer has logged on come first, most
    recent first, then by the owner's latest log, then by owner name.
    Requires authentication. 30 requests per minute.
    """
    friendsBoards(input: FriendsBoardsInput): FriendBoardConnection!

    """
    Search public boards.
    """
    searchBoards(input: SearchBoardsInput!): UserBoardConnection!

    """
    Find published, listed public spray walls using anonymous visibility, including for signed-in callers.
    Supports text, exact angles, proximity and pagination; catalogue selectors are ignored.
    Limited to 50 results per request and 300 requests per minute per caller.
    """
    publicSprayWalls(input: SearchBoardsInput!): UserBoardConnection!

    "Search all active registered boards, including private boards. Global admins only."
    adminBoards(input: AdminBoardsInput!): AdminBoardConnection!
    "Stored editable metadata for one active board. Global admins only."
    adminBoard(boardUuid: ID!): AdminBoard

    "Public physical boards ranked by distinct climbers before limiting; optionally within one public gym."
    boardDiscovery(input: BoardDiscoveryInput): [BoardDiscoveryBoard!]!

    "Headline usage numbers for the marketing site. Public, cached, no auth."
    communityStats: CommunityStats!

    """
    Get popular board configurations ranked by climb count.
    """
    popularBoardConfigs(input: PopularBoardConfigsInput): PopularBoardConfigConnection!

    """
    Get leaderboard for a board. Anonymous access is allowed for public and
    system-shared boards; private boards are masked as NOT_FOUND for anonymous
    callers. The 'day' period is a rolling last-24-hours window, not the
    calendar day so far (labelled "Today" for display, but not a UTC/local
    midnight boundary).
    """
    boardLeaderboard(input: BoardLeaderboardInput!): BoardLeaderboard!

    """
    Get the user's default board (first owned, then most used).
    Requires authentication.
    """
    defaultBoard: UserBoard

    # ============================================
    # Gym Entity Queries
    # ============================================

    """
    Get a gym by UUID.
    """
    gym(gymUuid: ID!): Gym

    """
    Get a gym by slug (for URL routing).
    """
    gymBySlug(slug: String!): Gym

    """
    Get current user's gyms (owned + optionally followed).
    Requires authentication.
    """
    myGyms(input: MyGymsInput): GymConnection!

    """
    Search public gyms.
    """
    searchGyms(input: SearchGymsInput!): GymConnection!
    "Canonical public venues for sitemap publication. Fails rather than truncating when the sitemap budget is exceeded."
    publicGymSitemap: [GymSitemapEntry!]!
    "City/town suggestions; query must contain 3–80 characters. At most five results."
    searchPlaces(query: String!): [PlaceSuggestion!]!
    "Explicit address search for a map pin. Authentication required; 5–500 characters; no autocomplete."
    lookupGymAddressCoordinates(address: String!): GymAddressCoordinates

    """
    Live gyms that resemble one the user is about to create, so they can view or
    claim an existing gym instead of making a duplicate. Authenticated + rate
    limited. Matches by exact normalized name within 5 km, any name within 150 m,
    or substring name similarity within 1 km; coordinates optional. Nearest first,
    capped at five.
    """
    findSimilarGyms(input: FindSimilarGymsInput!): [SimilarGym!]!

    """
    Get members of a gym.
    """
    gymMembers(input: GymMembersInput!): GymMemberConnection!

    """
    A gym's linked, non-deleted boards (user_boards.gym_id = gym.id), ordered by
    name. Auth-optional and viewer-scoped: viewers who can edit the gym (owner,
    gym admin/editor, or a covering community admin/leader) see every linked
    board; everyone else — including anonymous callers — sees only publicly
    listed boards (isPublic AND NOT isUnlisted, matching searchBoards' discovery
    convention: unlisted = link-only, never enumerated). Powers the manage-gym
    board pickers and the anonymous leaderboard embed. A missing gym, or a
    private gym seen by a non-editor, throws NOT_FOUND (existence is masked).
    Rate-limited.
    """
    gymBoards(gymUuid: ID!): [UserBoard!]!

    """
    Walls that may already be the one a climber is about to add at a gym (#8151):
    boards of the given type on the gym, on listings merged into it, and on
    public, listed gyms within 150 m (at most 10). Only walls the caller can see
    are returned or counted: their own, and public listed boards. A private gym
    the caller can't edit throws NOT_FOUND. Auth-optional and rate-limited. A
    failed lookup throws; it never answers with an empty list.
    """
    existingWallCandidates(input: ExistingWallCandidatesInput!): ExistingWallCandidates!

    """
    Boards that probably belong to a gym but aren't linked to it yet, for the
    gym's Boards tab. Requires edit access to the gym. Returns two kinds of
    candidate: boards on a listing whose merged_into chain resolves to this gym
    (they should have followed the merge), and boards within ~150 m of the gym's
    location that are either unlinked or attached to a synced (SYSTEM) listing at
    the same spot. Merged-twin candidates first, then nearest. Capped at 25.
    """
    strayBoardsForGym(gymUuid: ID!): [StrayBoard!]!

    """
    List pending gym ownership claims for the admin review queue (admin only).
    """
    pendingGymClaims(input: PendingGymClaimsInput): GymClaimConnection!

    """
    Claims that approved themselves (admin only), newest first: approved ones
    an admin can revert with revertGymClaim, and ones already reverted.
    """
    autoApprovedGymClaims(input: AutoApprovedGymClaimsInput): GymClaimConnection!

    """
    List submitted app feedback (bug reports + ratings) for the admin feedback
    dashboard, enriched with the reporter's identity and triage state. Admin
    only. Supports filtering by type/status/platform and free-text search over
    the comment, with offset pagination.
    """
    myAppBugReports(input: AppBugReportsInput): AppBugReportConnection!
    appBugReport(id: ID!): AppBugReport
    appBugReportMessages(input: AppBugReportMessagesInput!): AppBugReportMessageConnection!
    adminAppFeedback(input: AdminAppFeedbackInput): AdminAppFeedbackResult!
    "Current release context. Available without signing in."
    mobileReleaseStatus(input: MobileReleaseStatusInput!): ReleaseContext!
    "Stored report release diagnostics; empty for callers without an admin role on this board."
    proposalReportReleaseContexts(proposalUuid: ID!): [ProposalReportReleaseContext!]!

    """
    Crowdsourced QA: the open pull requests among \`prNumbers\` (the tester's
    loadable \`pr-<n>\` OTA branches), each with its title, \`## Test plan\`
    steps, \`Risk: N/5\`, and the caller's latest verdict. Tester role required.
    Closed/unknown numbers are omitted; at most 50 per call.

    \`includeBuilding\` adds every open PR whose preview bundle is publishing
    right now. Those have no branch yet, so the caller cannot name them in
    \`prNumbers\` — the app shows them as an unloadable "building" row rather
    than leaving a tester who just pushed staring at an empty list.
    """
    qaPreviews(prNumbers: [Int!]!, includeBuilding: Boolean): [QaPreview!]!

    """
    A gym owner's activity snapshot: unique climbers, ascents, top climbs, and
    busiest weekdays for the current window plus the equally-long window before
    it (for week-over-week deltas). Requires gym edit access (owner, gym
    admin/editor, or a covering community admin/leader). Every aggregate is
    bounded to the gym's linked boards and the time window.
    """
    gymStats(input: GymStatsInput!): GymStats!
    "Compare current inventory and attributable sends. Requires live gym staff access."
    gymGradeComparison(input: GymStatsInput!): GymGradeComparison!
    gymGradeCollectionOptions(input: GymGradeCollectionOptionsInput!): GymGradeCollectionPage!

    """
    Candidate duplicate-gym clusters for the /admin/gym-duplicates review queue
    (admin only). Tiered by how tightly members sit together (A: within 20 m,
    B: within 150 m). Clusters an admin has dismissed are excluded. Paginated.
    """
    duplicateGymClusters(input: DuplicateGymClustersInput): DuplicateGymClusterConnection!

    """
    Alias-less, system-owned live gyms with no location-sync source — the orphan
    audit list (admin only). List-only; no bulk action.
    """
    orphanGyms(input: OrphanGymsInput): OrphanGymConnection!

    """
    Frozen gym or board rows awaiting an explicit location-sync release (global
    admin only). Includes soft-deleted rows because a later source sync may
    deliberately resurrect them. Merged gyms are excluded.
    """
    frozenLocationSyncEntities(input: FrozenLocationSyncEntitiesInput!): FrozenLocationSyncEntityConnection!

    """
    Resolve both halves of a proposed gym ownership handover — the gym and the
    incoming owner — so the confirm step can name them (global admin only).
    Read-only; nothing moves until reassignGymOwner is called.
    """
    gymOwnershipLookup(input: GymOwnershipLookupInput!): GymOwnershipLookupResult!

    """
    The traced hold silhouettes this backend ships for a board config, alongside
    the hand-drawn corrections that supersede them (admin only, scoped to the
    board). Read-only; the editor renders both and offers a revert.
    """
    holdOutlines(input: HoldOutlineConfigInput!): BoardHoldOutlines!

    # ============================================
    # Spray Wall Queries
    # ============================================

    """
    One spray wall by uuid (the \`user_boards\` uuid it is keyed on).

    Visible to the owner, to a member of the gym the wall is attached to, and to
    anyone at all when the wall is public or unlisted — an unlisted wall is
    reachable by uuid and nowhere else. Null when the wall does not exist, is
    deleted, or the viewer may not see it: the three are deliberately
    indistinguishable, so a private wall's existence does not leak.
    """
    sprayWall(uuid: ID!): SprayWall

    """
    The spray wall occupying a catalogue layout id, for a client holding only a
    board config. Same visibility rules as \`sprayWall\`.
    """
    sprayWallByLayout(layoutId: Int!, sprayWallUuid: String): SprayWall

    """
    Everything needed to render a wall at one version: the photo, the homography
    and the holds alive at that version. Omit \`version\` for the published one.

    A version the viewer may not see (a draft on somebody else's wall) is null,
    as is a wall with nothing published yet.
    """
    sprayWallRenderData(uuid: ID!, version: Int): SprayWallRenderData

    """
    A spray wall's LED setup, for lighting it from this phone. Anyone who can read
    the wall gets it, with the same rules as \`sprayWall\`; null when the wall does
    not exist, is deleted, or this viewer may not see it. \`setup\` is null when the
    wall has no saved setup yet.
    """
    sprayWallLedSetup(boardUuid: ID!): SprayWallLedSetupView

    """
    The generated wall looks of one version (\`wall-crop\`, \`hold-cutouts\`) and
    its photo-quality verdict. Omit \`version\` for the published one. Same
    visibility rules as \`sprayWallRenderData\`; null where that is null.
    """
    sprayWallArt(uuid: ID!, version: Int): SprayWallArt

    """
    How many climbs set on this wall use each of the given holds, for the hold
    editor to ask before it removes (or moves) one that published climbs use.
    One row per distinct requested hold, zeros included. Hidden climbs and
    climbs a full reset retired are not counted. Same gate as editing the
    wall's holds; refused on an archived wall. At most 500 holds per call.
    """
    sprayWallHoldUsage(wallUuid: ID!, holdIds: [Int!]!): [SprayWallHoldUsage!]!

    """
    Distinct published and draft climbs that use any of the given holds. A climb
    using several requested holds counts once. Same editing and archive gates
    as sprayWallHoldUsage. Accepts up to the wall's 1500 holds in one call.
    """
    sprayWallHoldUsageSummary(wallUuid: ID!, holdIds: [Int!]!): SprayWallHoldUsageSummary!

    "Every wall the caller owns, newest first. Includes walls with no published version."
    mySprayWalls: [SprayWall!]!

    """
    Spray wall reports still waiting on a decision, newest first. Community admins
    only (\`spray\`-scoped or global). Pass a wall uuid to read just that wall's.
    """
    sprayWallReports(uuid: ID): [SprayWallReport!]!

    """
    What a reset WOULD do: match the detections from a new photo against the
    holds on the wall today and report kept / removed / added.

    Writes nothing — not one row — so a client may call it as often as the owner
    drags a hold around. The detections are expected in the wall's CANONICAL
    frame, i.e. already mapped through the draft version's own homography, which
    is the only reason two photographs taken from different spots can be compared
    at all. Editor only, since a proposal describes an unpublished draft.
    """
    proposeSprayWallReset(input: ProposeSprayWallResetInput!): SprayWallResetProposal
      @deprecated(
        reason: "In-place resets were retired. Always refuses with SPRAY_WALL_RESET_RETIRED; use resetSprayWall."
      )

    """
    A remix starting point: a climb on a spray wall with every hold it has since
    lost stripped out of its frames.

    Gated by exactly the rule \`saveClimb\` applies to a spray climb write: the
    owner, a member of the wall's gym, or anyone on a public wall — plus the
    share-link capability, which is \`sprayWallUuid\`. Send the wall's uuid and an
    UNLISTED wall opens up, the same way it does for setting a climb on it; a
    PRIVATE wall refuses everyone but its principals, uuid or not. Null when the
    climb is not on a spray wall, or when the viewer may not see the wall — the two
    are indistinguishable on purpose.

    The PARENT is shown even when it is no longer climbable (epic decision
    2026-09-14): a climb that lost three holds is exactly the one worth remixing.
    """
    remixClimb(parentUuid: ID!, sprayWallUuid: ID): SprayRemixSeed
      @deprecated(reason: "Remix after a reset was retired. Always null.")

    """
    Every spray wall attached to a gym that the caller may see, by wall name.

    NOT the same rule as \`sprayWall\`: a listing is enumerable, so the unlisted
    exemption does not apply. Gym members see the gym's walls including private
    ones; everyone else — logged out included, which is how the web gym page reads
    this — sees only public walls. An unknown gym is an empty list, not an error.
    """
    gymSprayWalls(gymUuid: ID!): [SprayWall!]!

    # ============================================
    # Gym Kiosk Queries
    # ============================================

    """
    A gym's public kiosk (smart-TV wall dashboard) by gym slug, with an optional
    kiosk slug. Public read, rate-limited, no login: a public gym's kiosks are
    visible to anyone; a private gym's are visible only to a viewer who can edit
    it (everyone else gets null, indistinguishable from a missing gym/kiosk). When
    \`kioskSlug\` is omitted the gym's oldest live kiosk is returned as the default.
    Returns null when the gym or kiosk doesn't exist or isn't visible. The
    \`boards\` list is resolved in slot order with dead/hidden slots dropped; the
    \`layout\` JSON is read leniently (a corrupt stored layout degrades to empty).
    """
    gymKiosk(gymSlug: String!, kioskSlug: String): GymKiosk

    """
    All of a gym's live kiosks (oldest first) for the manage UI. Requires gym edit
    access (owner, gym admin/editor, or a covering community admin/leader).
    """
    gymKiosks(gymUuid: ID!): [GymKiosk!]!

    # ============================================
    # Notification Queries (require auth)
    # ============================================

    """
    Get notifications for the current user.
    """
    notifications(unreadOnly: Boolean, limit: Int, offset: Int): NotificationConnection!

    "One pending request in your inbox, including its Approve/Decline actor."
    requestNotification(notificationUuid: ID!): GroupedNotification

    """
    Get grouped notifications for the current user.
    Groups notifications by (type, entity_type, entity_id).
    """
    groupedNotifications(limit: Int, offset: Int): GroupedNotificationConnection!

    """
    Get unread notification count for the current user.
    """
    unreadNotificationCount: Int!

    """
    Get every distinct actor behind one notification group, newest first.
    A grouped row only carries the first three actors, so this is how a client
    shows all of them — the follow-back list behind "Sarah and 4 others started
    following you". Returns FollowConnection because PublicUserProfile already
    carries isFollowedByMe, which is what a follow-back list needs.
    Requires authentication; scoped to the caller's own notifications.
    """
    notificationActors(input: NotificationActorsInput!): FollowConnection!

    # ============================================
    # Community Proposals Queries
    # ============================================

    """
    Get proposals for a specific climb.
    """
    climbProposals(input: GetClimbProposalsInput!): ProposalConnection!

    """
    Browse proposals across all climbs with filters.
    """
    browseProposals(input: BrowseProposalsInput!): ProposalConnection!

    """
    Get community status for a specific climb at an angle.
    """
    climbCommunityStatus(climbUuid: String!, boardType: String!, angle: Int!): ClimbCommunityStatus!

    """
    Get community status for multiple climbs (batch).
    """
    bulkClimbCommunityStatus(climbUuids: [String!]!, boardType: String!, angle: Int!): [ClimbCommunityStatus!]!

    """
    Get classic status for a climb (angle-independent).
    """
    climbClassicStatus(climbUuid: String!, boardType: String!): ClimbClassicStatus!

    """
    Get community settings for a scope.
    """
    communitySettings(scope: String!, scopeKey: String!): [CommunitySetting!]!

    """
    Get all community role assignments.
    """
    communityRoles(boardType: String): [CommunityRoleAssignment!]!

    """
    Get the current user's community roles.
    """
    myRoles: [CommunityRoleAssignment!]!

    # ============================================
    # Comments & Votes Queries
    # ============================================

    """
    Get comments for an entity.
    """
    comments(input: CommentsInput!): CommentConnection!

    """
    Get a global feed of recent comments across all entities.
    Supports board filtering. Always chronological (newest first).
    """
    globalCommentFeed(input: GlobalCommentFeedInput): CommentConnection!

    """
    Get vote summary for a single entity.
    """
    voteSummary(entityType: SocialEntityType!, entityId: String!): VoteSummary!

    """
    Get vote summaries for multiple entities of the same type.
    """
    bulkVoteSummaries(input: BulkVoteSummaryInput!): [VoteSummary!]!

    """
    Retired: climb edits are no longer recorded as revisions. Always empty.
    """
    climbRevisions(boardType: String!, climbUuid: String!): [ClimbRevision!]!
      @deprecated(reason: "Climb revision history was retired. Always empty.")

    # ============================================
    # Beta Link Queries
    # ============================================

    """
    Get external (Instagram, TikTok) beta links for a climb.
    Live-checks each post and omits any that have been deleted or made private.
    Caches thumbnails to our S3 bucket on first read.
    """
    betaLinks(boardType: String!, climbUuid: String!): [BetaLink!]!

    """
    Most recent beta videos across all climbs. Returns only rows whose
    thumbnails are already cached in our S3; no live IG/TikTok enrichment.
    """
    recentBetaLinks(limit: Int = 20, boardType: String, layoutId: Int): [RecentBetaLink!]!

    """
    Beta videos contributed by a specific Boardsesh user, ordered
    most-recent-first. Matches both videos this user added directly and
    videos posted under the Instagram handle linked from their profile.
    Returns only rows whose thumbnails are cached in our S3.
    Paginate with offset (the page size is limit); the caller infers
    "has more" from a full page coming back.
    """
    userBetaLinks(userId: String!, limit: Int = 50, offset: Int = 0): [RecentBetaLink!]!

    """
    Resolve scraped Instagram posts against Boardsesh: which beta videos are
    missing, already linked, ambiguous, or unmatched. Read-only — the client
    attaches the missing ones via the attachBetaLink mutation.
    """
    instagramBetaScan(input: InstagramBetaScanInput!): InstagramBetaScanResult!

    """
    Live preview metadata for a shared Instagram/TikTok URL, before it's
    attached. Powers the mobile share flow: shows the post thumbnail/caption and
    lets the client auto-match the climb from the caption. Best-effort — returns
    null fields rather than throwing when the post is unavailable.
    """
    betaLinkPreview(link: String!): BetaLinkPreview!

    """
    Connection state of every supported external platform integration for the
    current user, including never-connected providers (connected: false).
    Requires authentication.
    """
    integrations: [IntegrationStatus!]!
    "The caller's durable export result for a session; null before export."
    sessionIntegrationExport(provider: IntegrationProvider!, sessionId: ID!): IntegrationExportResult
    "A personal summary card for a finished recorded session. Requires session participation."
    integrationSessionPreview(sessionId: ID!, format: SessionCardFormat = SQUARE): IntegrationSessionPreview!

    # ============================================
    # Offline Sync Pull Queries (Phase 2, require auth)
    # ============================================
    #
    # Incremental pull with a composite (updatedAt, syncSeq) cursor. Each returns
    # snake_case JSON documents (keys = mobile local columns). User-data queries
    # are scoped to the authenticated user; board-data queries are scoped by
    # boardType. See docs/data/sync-table-manifest.md.

    "Pull the authenticated user's ticks changed since the cursor."
    syncTicks(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!

    "Pull the authenticated user's owned playlists changed since the cursor."
    syncPlaylists(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!

    "Pull playlist-climb rows for the user's owned playlists, changed since the cursor."
    syncPlaylistClimbs(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!

    "Pull the authenticated user's favorites changed since the cursor."
    syncFavorites(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!

    "Pull the authenticated user's user-follows changed since the cursor."
    syncUserFollows(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!

    "Pull the authenticated user's setter-follows changed since the cursor."
    syncSetterFollows(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!

    "Pull the authenticated user's playlist-follows changed since the cursor."
    syncPlaylistFollows(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!

    "Read a saved climb immediately: own drafts or published spray climbs on accessible walls."
    syncClimbDocuments(boardType: String!, layoutId: Int!, climbUuid: ID!, sprayWallUuid: ID): SyncClimbDocuments

    """
    Pull board climbs for a board type, changed since the cursor (reference data).
    Optional layoutId/sizeId narrow the pull to a single layout/size (all sets) so a
    downloaded board stays a fixed, cacheable superset. sizeId is ignored for moonboard.
    """
    syncClimbs(
      boardType: String!
      layoutId: Int
      sizeId: Int
      sprayWallUuid: String
      cursor: SyncCursorInput
      limit: Int! = 500
      audience: SyncAudience = ALL
      snapshotClimbWatermark: SyncCursorInput
    ): SyncResult!

    """
    Pull board climb stats for a board type, changed since the cursor (reference data).
    Optional layoutId/sizeId scope stats to the climbs of that layout/size via board_climbs.
    """
    syncClimbStats(
      boardType: String!
      layoutId: Int
      sizeId: Int
      sprayWallUuid: String
      cursor: SyncCursorInput
      limit: Int! = 500
      audience: SyncAudience = ALL
      snapshotClimbWatermark: SyncCursorInput
    ): SyncResult!

    """
    Pull Boardsesh grades for a board type, changed since the cursor (reference data).
    Optional layoutId/sizeId scope grades to the climbs of that layout/size via board_climbs.
    """
    syncClimbGrades(
      boardType: String!
      layoutId: Int
      sizeId: Int
      sprayWallUuid: String
      cursor: SyncCursorInput
      limit: Int! = 500
      audience: SyncAudience = ALL
      snapshotClimbWatermark: SyncCursorInput
    ): SyncResult!

    """
    Pull the spray wall at a layout, changed since the cursor (reference data).

    Carries the wall's canonical frame, its published version number, the holds
    alive at that version, that version's homography, and the private-bucket
    photo key plus a short-lived presigned URL for the bytes. Gated on the
    by-layout visibility rule — owner, gym member, or a public wall — so an
    unlisted wall does NOT resolve here: a layout id comes out of a sequence and
    is not the capability a wall uuid is. An unreadable, unscoped or non-spray
    request gets an ordinary empty page rather than an error; an UNAUTHENTICATED
    one is rejected, like every other sync pull.

    sizeId is accepted for symmetry with the other per-board pulls and is a
    no-op: a wall is its own size, so layoutId already names exactly one wall.
    """
    syncSprayWalls(
      boardType: String!
      layoutId: Int
      sizeId: Int
      sprayWallUuid: String
      cursor: SyncCursorInput
      limit: Int! = 500
    ): SyncResult!

    "Pull hard deletions (user-scoped + reference data) since the cursor."
    syncDeletions(cursor: SyncCursorInput, limit: Int! = 500): SyncDeletionsResult!

    # ============================================
    # CNC build packs
    # ============================================

    """
    Everything Boardsesh sells a CNC build pack for, with prices and the
    manufacturing choices each wall allows. Public: the configurator renders
    this before anyone signs in.
    """
    cncCatalog: CncCatalog!

    """
    Panel layout for a configuration: panels, seams, keep-outs and a BOM
    preview, straight from the pack generator. Public, rate-limited, and
    validated against the catalogue before the generator is touched.

    Set \`includeHoles\` to draw the drill pattern; it adds roughly 40 KB of
    hole positions and is left off for a plain panel outline. Requesting the
    hole list requires a signed-in user and is held to a tighter rate limit
    than the hole-free preview. Hold ids and set-screw angles are never
    returned.
    """
    cncLayout(config: CncBoardConfigInput!, includeHoles: Boolean): JSON!

    "The signed-in buyer's own orders, newest first. Requires authentication."
    myCncOrders: [CncOrder!]!

    """
    One order by its licence id. Returns null for a licence that does not
    exist and for one belonging to someone else — a licence id identifies an
    order, it never grants access to it. Requires authentication.
    """
    cncOrder(licenceId: String!): CncOrder

    """
    Every buyer's orders, newest first — the list behind \`/admin/build-plans\`.
    Admin only.

    Carries the three fields \`CncOrder\` withholds (licensee email, attempts,
    the generator's real error), because those are what an operator needs to
    answer "whose pack is this, why did it fail, and who do I write to". Filter
    with \`status\` to work one bucket at a time; \`limit\` defaults to 25 and
    is capped at 100, and \`cursor\` comes from the previous page.
    """
    adminCncOrders(status: CncOrderStatus, limit: Int, cursor: String): CncOrderConnection!
  }
`;

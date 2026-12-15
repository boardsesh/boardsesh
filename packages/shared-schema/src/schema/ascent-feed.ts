export const ascentFeedTypeDefs = /* GraphQL */ `
  # ============================================
  # Activity Feed Types
  # ============================================

  """
  The board configuration a logged climb should be drawn on, resolved server-side
  against the climber's own boards: the board the ascent was logged against when
  it has one, else the smallest board of theirs the climb fits on, else the size
  closest to their biggest board of that type.

  Null on feeds that don't resolve it — clients then fall back to the layout's
  default configuration (its biggest size with every set installed).
  """
  type RenderBoardConfig {
    "Layout to render with — the climb's layout unless the climber's board says otherwise"
    layoutId: Int!
    "Product size to render at"
    sizeId: Int!
    "Hold sets installed on that board"
    setIds: [Int!]!
  }

  """
  A climb ascent with enriched data for activity feeds.
  """
  type AscentFeedItem {
    "Tick UUID"
    uuid: ID!
    "UUID of the climb"
    climbUuid: String!
    "Name of the climb"
    climbName: String!
    "Username of the setter"
    setterUsername: String
    "Board type"
    boardType: String!
    "Specific board entity id, when this ascent is safe to associate with a named board"
    boardId: Int
    "Specific board display name, when this ascent is safe to associate with a named board"
    boardDisplayName: String
    "Layout ID"
    layoutId: Int
    "Board configuration to draw this ascent on. Populated by userAscentsFeed and userGroupedAscentsFeed."
    renderBoard: RenderBoardConfig
    "Board angle"
    angle: Int!
    "Whether climb was mirrored"
    isMirror: Boolean!
    "Result of the attempt"
    status: TickStatus!
    "Number of attempts"
    attemptCount: Int!
    "Raw per-tick quality rating (1-5). Null for a tick pulled from Kilter, which carries no per-tick quality. Read \`effectiveQuality\` for the value to display."
    quality: Int
    "Effective quality for display: COALESCE(quality, the climber's own synced star rating for this climb+angle from board_climb_ratings). Both are 1-5 native (no rescaling). Still nullable when neither exists."
    effectiveQuality: Int
    "Difficulty rating"
    difficulty: Int
    "Human-readable difficulty name"
    difficultyName: String
    "Consensus difficulty rounded to the nearest grade ID"
    consensusDifficulty: Int
    "Human-readable consensus difficulty name"
    consensusDifficultyName: String
    "Boardsesh grade on the shared difficulty scale (COALESCE of the cross-board universal grade and the within-board local grade) for this ascent's climb at its angle. Null when no grade row exists. Use boardseshConfidence to distinguish trusted, setter-only, and projected values."
    boardseshDifficulty: Float
    "Boardsesh grade confidence tier ('confirmed' | 'provisional' | 'setter_only' | 'cross_angle_estimate' | 'moonboard_angle_estimate' | 'moonboard_wide_angle_estimate'). All three estimate tiers are for an angle nobody has climbed and are not ascent-backed. Null when no grade row exists."
    boardseshConfidence: String
    "Average quality rating from all users"
    qualityAverage: Float
    """
    Whether the user has a beta video for this CLIMB — a board_beta_links row
    they created, one matching their Instagram handle (legacy synced rows), or
    one attached to the tick. Populated by userAscentsFeed and
    userAscentCaptionMatches; null on feeds that don't resolve it
    (following/global activity).
    """
    hasBetaVideo: Boolean
    "Whether a beta video is attached to this exact ascent. Legacy climb-level links do not occupy it."
    hasTickBetaVideo: Boolean
    "Whether this is a benchmark climb"
    isBenchmark: Boolean!
    "Whether matching is disallowed on this climb"
    isNoMatch: Boolean!
    "Structured climb characteristics (e.g. 'no_match', 'method_footless'). Decode with @boardsesh/shared-schema helpers (isNoMatch / getMoonBoardMethod)."
    characteristics: [String!]
    "Comment"
    comment: String!
    "When climbed (ISO 8601)"
    climbedAt: String!
    "Encoded hold frames for thumbnail display"
    frames: String
    "The climb revision this was logged against. 1 on a climb nobody has edited; null when it is not known (imports, and logs older than the field)."
    climbRevision: Int
    "Always null. Revision history was retired, so no log is marked as made on an earlier version."
    climbCurrentRevision: Int @deprecated(reason: "Climb revision history was retired. Always null.")
  }

  """
  Paginated ascent feed result.
  """
  type AscentFeedResult {
    "List of ascent feed items"
    items: [AscentFeedItem!]!
    "Total count for pagination"
    totalCount: Int!
    "Whether more items are available"
    hasMore: Boolean!
  }

  """
  Grouped climb attempts for a single climb on a single day.
  Useful for displaying activity summaries.
  """
  type GroupedAscentFeedItem {
    "Unique key for this group (climbUuid-date)"
    key: String!
    "UUID of the climb"
    climbUuid: String!
    "Name of the climb"
    climbName: String!
    "Username of the setter"
    setterUsername: String
    "Board type"
    boardType: String!
    "Layout ID"
    layoutId: Int
    "Board configuration to draw this group's climb on. Populated by userGroupedAscentsFeed."
    renderBoard: RenderBoardConfig
    "Board angle"
    angle: Int!
    "Whether climb was mirrored"
    isMirror: Boolean!
    "Encoded hold frames for thumbnail"
    frames: String
    "Human-readable difficulty name"
    difficultyName: String
    "Whether this is a benchmark climb"
    isBenchmark: Boolean!
    "Whether matching is disallowed on this climb"
    isNoMatch: Boolean!
    "Structured climb characteristics (e.g. 'no_match', 'method_footless'). Decode with @boardsesh/shared-schema helpers (isNoMatch / getMoonBoardMethod)."
    characteristics: [String!]
    "Date of the attempts (YYYY-MM-DD)"
    date: String!
    "Number of flash sends"
    flashCount: Int!
    "Number of regular sends"
    sendCount: Int!
    "Number of attempts without send"
    attemptCount: Int!
    "Best quality rating from any attempt"
    bestQuality: Int
    "Most recent comment"
    latestComment: String
    "Individual items in this group"
    items: [AscentFeedItem!]!
  }

  """
  Paginated grouped ascent feed result.
  """
  type GroupedAscentFeedResult {
    "List of grouped items"
    groups: [GroupedAscentFeedItem!]!
    "Total count"
    totalCount: Int!
    "Whether more groups are available"
    hasMore: Boolean!
  }

  """
  Narrows userLoggedSetters to the same board scope as the logbook.
  """
  input UserLoggedSettersInput {
    "Optional board type filter for multiple board types"
    boardTypes: [String!]
    "Optional layout filters within the selected board type"
    layoutIds: [Int!]
    "Optional case-insensitive partial match on the setter username"
    search: String
    "Maximum number of setters to return (default 50, max 200)"
    limit: Int
  }

  """
  A setter of climbs the user has logged.
  """
  type LoggedSetter {
    "Setter username, as on the climb"
    setterUsername: String!
    "How many of the user's logged ascents are on this setter's climbs"
    tickCount: Int!
  }

  """
  Pagination input for ascent feeds.
  """
  input AscentFeedInput {
    "Maximum number of items to return"
    limit: Int
    "Number of items to skip"
    offset: Int
    "Optional board type filter (kilter, tension, moonboard)"
    boardType: String
    "Optional board type filter for multiple board types"
    boardTypes: [String!]
    "Optional layout filters within the selected board type"
    layoutIds: [Int!]
    "Legacy status filter (flash, send, attempt)"
    status: String
    "Status mode filter: both, send, attempt"
    statusMode: String
    "When true, only include flashes within the selected status mode"
    flashOnly: Boolean
    "Optional climb name search (case-insensitive partial match)"
    climbName: String
    "Optional exact climb UUID filter; aliases resolve to the canonical climb"
    climbUuid: String
    "Optional minimum difficulty filter (difficulty_id)"
    minDifficulty: Int
    "Optional maximum difficulty filter (difficulty_id)"
    maxDifficulty: Int
    "Optional minimum wall angle filter"
    minAngle: Int
    "Optional maximum wall angle filter"
    maxAngle: Int
    "When true, only include benchmark climbs"
    benchmarkOnly: Boolean
    "Only include ascents the climber rated at least this many stars (1-5): the tick's own stars, else their synced rating, as the logbook row shows"
    minQuality: Int
    "Only include climbs by these setters (exact setter usernames)"
    setterUsernames: [String!]
    "Leave out ascents of climbs the community has hidden. For surfaces that headline one ascent; the logbook itself keeps them."
    excludeHiddenClimbs: Boolean
    "Primary sort field"
    sortBy: String
    "Primary sort order: desc (default) or asc"
    sortOrder: String
    "Optional secondary sort field"
    secondarySortBy: String
    "Optional secondary sort order"
    secondarySortOrder: String
    "Optional start of the date range, inclusive. Either a calendar day (YYYY-MM-DD, from that UTC day's midnight) or an ISO 8601 instant with Z or an offset (from exactly that instant)."
    fromDate: String
    "Optional end of the date range. Either a calendar day (YYYY-MM-DD, through the end of that UTC day, inclusive) or an ISO 8601 instant with Z or an offset (EXCLUSIVE: send the start of the day after the last local day you want)."
    toDate: String
  }
`;

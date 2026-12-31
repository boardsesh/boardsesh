export const ticksTypeDefs = /* GraphQL */ `
  "Public projection of a log entry. Never carries account sync or provider metadata."
  type LogbookTick {
    uuid: ID!
    boardType: String!
    climbUuid: String!
    climbedAt: String!
    status: TickStatus!
    angle: Int!
    isMirror: Boolean!
    attemptCount: Int!
    quality: Int
    difficulty: Int
    comment: String!
    boardDisplayName: String
  }
  type UserTicksPage {
    items: [LogbookTick!]!
    nextCursor: String
    requiresSignIn: Boolean!
  }
  extend type AscentFeedResult {
    requiresSignIn: Boolean!
  }
  extend type GroupedAscentFeedResult {
    requiresSignIn: Boolean!
    "Position when the 100-entry ceiling splits a grouped page."
    nextGroupPage: LogbookGroupPage
  }
  type LogbookGroupPage {
    offset: Int!
    groupItemOffset: Int!
  }
  extend input AscentFeedInput {
    groupItemOffset: Int
  }
  extend type Query {
    userTicksPage(userId: ID!, boardType: String, first: Int = 50, after: String): UserTicksPage!
    "The signed-in climber's current votes. Null when the feature is off."
    getMyClimbOpinion(boardType: String!, climbUuid: String!, angle: Int!): ClimbOpinion
    "Whether the signed-in climber should use synced opinions, even when the current page is empty."
    climbOpinionReadsEnabled: Boolean!
    "Pull the signed-in climber's current votes, including withdrawn fields."
    syncClimbOpinions(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
  }

  type ClimbOpinion {
    boardType: String!
    climbUuid: String!
    angle: Int!
    quality: Int
    difficulty: Int
    ratingUpdatedAt: String
    difficultyUpdatedAt: String
    "Server row revision in UTC, including provider removals and relinks."
    updatedAt: String
  }

  type TickBoardOption {
    uuid: ID!
    name: String!
    boardType: String!
    layoutId: Int!
    sizeId: Int!
    setIds: String!
  }

  type TickBoardOptions {
    currentBoard: TickBoardOption
    boards: [TickBoardOption!]!
    totalCount: Int!
    hasMore: Boolean!
  }
  # ============================================
  # Ticks Types (Local Ascent Tracking)
  # ============================================

  """
  Status of a climb attempt.
  """
  enum TickStatus {
    "Completed on first attempt"
    flash
    "Completed after multiple attempts"
    send
    "Did not complete"
    attempt
  }

  """
  A recorded climb attempt or completion.
  """
  type Tick {
    "Live votes, available only on the signed-in climber’s own ticks query."
    currentOpinion: ClimbOpinion
    "Unique identifier for this tick"
    uuid: ID!
    "User who recorded this tick"
    userId: ID!
    "Board type"
    boardType: String!
    "UUID of the climb attempted"
    climbUuid: String!
    "Retired with climb revisions. The stored value: null on every imported tick and on every tick saved since the server stopped recording it; a number only on ticks saved while it did."
    climbRevision: Int
    "Board angle when attempted"
    angle: Int!
    "Whether the climb was mirrored"
    isMirror: Boolean!
    "Result of the attempt"
    status: TickStatus!
    "Number of attempts before success (or total attempts if not sent)"
    attemptCount: Int!
    "User's quality rating (1-5). Raw per-tick value — null for a tick pulled from Kilter, which carries no per-tick quality. Read \`effectiveQuality\` for the value to display."
    quality: Int
    "Effective quality for display: COALESCE(quality, the climber's own synced star rating for this climb+angle from board_climb_ratings). Both are 1-5 native (no rescaling). Still nullable when neither exists. Populated by read queries; mutation responses don't compute it."
    effectiveQuality: Int
    "User's personal grade override as a difficulty_id. Null means the user did not attach a personal grade — read \`effectiveDifficulty\` for the value to display (it falls back to the climb's consensus). See docs/data/ascents-and-attempts.md."
    difficulty: Int
    "Effective grade for display and aggregation: COALESCE(difficulty, ROUND(consensus_difficulty)). Still nullable when the climb has no consensus yet."
    effectiveDifficulty: Int
    "Boardsesh grade on the shared difficulty scale (COALESCE of the cross-board universal grade and the within-board local grade), for this climb at the tick's angle. Null when no grade row exists. Fills the gap only for ungraded ascents: the user's own tick grade always wins, and the UI keeps the legacy consensus when this is null or 'setter_only'."
    boardseshDifficulty: Float
    "Boardsesh grade confidence tier: 'confirmed' | 'provisional' | 'setter_only' | 'cross_angle_estimate' | 'moonboard_angle_estimate' | 'moonboard_wide_angle_estimate'. All three estimate tiers are for an angle nobody has climbed and must not prefill a climber's first grade. Null when no grade row exists."
    boardseshConfidence: String
    "Whether this is a benchmark climb"
    isBenchmark: Boolean!
    "User's comment about the climb"
    comment: String!
    "When the climb was attempted (ISO 8601)"
    climbedAt: String!
    "When this record was created (ISO 8601)"
    createdAt: String!
    "When this record was last updated (ISO 8601)"
    updatedAt: String!
    "Session ID if climbed during a session"
    sessionId: String
    "Type of Aurora sync ('bid' or 'ascent')"
    auroraType: String
    "Aurora platform ID for this tick"
    auroraId: String
    "When synced to Aurora (ISO 8601)"
    auroraSyncedAt: String
    "Layout ID when the climb was attempted"
    layoutId: Int
    "Board entity ID if tick was associated with a board"
    boardId: Int
    "The wall's own name (user_boards.name), e.g. Garage for a spray wall. Served by userTicks (charts label a runtime-created wall with it) and by updateTick for an immediate editor refresh. Null when the tick has no board, or when the viewer may not see the board's identity."
    boardDisplayName: String
    # Social aggregates are only populated by read queries (e.g. \`ticks\`).
    # Mutation resolvers (\`saveTick\`, \`updateTick\`) don't compute them so they
    # are nullable here; when a client needs guaranteed counts, prefer
    # \`FollowingAscentFeedItem\` or a direct \`voteSummary\` / \`comments\` query.
    "Number of upvotes (likes) on this tick. Null unless populated by a read query."
    upvotes: Int
    "Number of downvotes on this tick. Null unless populated by a read query."
    downvotes: Int
    "Number of (non-deleted) comments on this tick. Null unless populated by a read query."
    commentCount: Int
  }

  """
  Input for recording a climb attempt.
  """
  enum TickReportingTimePrecision {
    instant
    day
  }

  input TickReportingTimeInput {
    precision: TickReportingTimePrecision!
    "The chosen calendar date, in YYYY-MM-DD form, for a day-only tick."
    date: String
    "IANA zone of the author’s chosen calendar date."
    timeZone: String
  }

  input SaveTickInput {
    "True to set or explicitly clear the star vote, false to keep it."
    qualityEdited: Boolean
    "True to set or explicitly clear the grade vote, false to keep it."
    difficultyEdited: Boolean
    "ISO instant the climber chose the opinions, independent of the climb date or offline delivery."
    opinionAt: String
    qualityOpinionAt: String
    privacy: PrivacyPublicationInput
    "Optional client-generated UUID for offline idempotent replay"
    uuid: ID
    "Board type"
    boardType: String!
    "Climb UUID"
    climbUuid: String!
    "Accepted and ignored: climb revisions were retired and a new tick stores none. Kept so a tick sent by an older app, or already queued offline, is not refused. No integer sent here fails the tick."
    climbRevision: Int
    "Board angle"
    angle: Int!
    "Whether climb was mirrored"
    isMirror: Boolean!
    "Result of the attempt"
    status: TickStatus!
    "Number of attempts"
    attemptCount: Int!
    "Quality rating (1-5)"
    quality: Int
    "Difficulty rating"
    difficulty: Int
    "Whether this is a benchmark climb"
    isBenchmark: Boolean!
    "Comment about the climb"
    comment: String!
    "When the climb was attempted (ISO 8601)"
    climbedAt: String!
    reportingTime: TickReportingTimeInput
    "Session ID if in a session"
    sessionId: String
    "Layout ID for board resolution"
    layoutId: Int
    "Size ID for board resolution"
    sizeId: Int
    "Set IDs for board resolution"
    setIds: String
    "Specific board entity this tick is on, by uuid. When provided, takes precedence over (layoutId, sizeId, setIds) resolution and lets ticks attach to a board the climber doesn't own (e.g. a seeded gym board)."
    boardUuid: String
    "Resolved shared board id (from resolveBoardForSerial) for the BLE-connected wall everyone is logging to. Used when no boardUuid is given; falls back to board-config resolution if it doesn't match the payload."
    boardId: Int
    "Optional Instagram or TikTok video URL to attach as beta for the climb"
    videoUrl: String
    "The author was told the published video is public even on a private account. Does not change the log."
    confirmPublicBeta: Boolean
  }

  """
  Input for updating an existing tick.
  All fields are optional — only provided fields are updated.
  """
  input UpdateTickInput {
    "Angle where the opinion was made. Reject a stale vote if the tick has since moved."
    opinionAngle: Int
    "True to set or explicitly clear the star vote, false to keep it."
    qualityEdited: Boolean
    "True to set or explicitly clear the grade vote, false to keep it."
    difficultyEdited: Boolean
    "ISO instant the climber chose the opinions, independent of the climb date or offline delivery."
    opinionAt: String
    qualityOpinionAt: String
    privacy: PrivacyPublicationInput
    "Omit to preserve attribution; null clears it; a UUID selects a compatible physical board."
    boardUuid: String
    "Result of the attempt"
    status: TickStatus
    "Number of attempts"
    attemptCount: Int
    "User's quality rating (1-5)"
    quality: Int
    "User's difficulty rating"
    difficulty: Int
    "Whether this is a benchmark ascent"
    isBenchmark: Boolean
    "User comment"
    comment: String
    "When the climb was attempted (ISO 8601)"
    climbedAt: String
    reportingTime: TickReportingTimeInput
    "Board angle to move this ascent to"
    angle: Int
  }

  """
  Input for fetching user's ticks.
  """
  input GetTicksInput {
    "Board type to filter by"
    boardType: String!
    "Optional list of climb UUIDs to filter by"
    climbUuids: [String!]
  }

  """
  Number of ticks a user has logged on a given board type. A lightweight
  aggregate (COUNT grouped by board_type) used to infer a default "home board"
  without fetching every tick history per board.
  """
  type BoardTickCount {
    "Board type"
    boardType: String!
    "Number of ticks logged on this board type"
    count: Int!
  }

  """
  Input for attaching an Instagram or TikTok video as beta for a climb.
  """
  input AttachBetaLinkInput {
    "The author was told the published video is public even on a private account. Does not change the log."
    confirmPublicBeta: Boolean
    privacy: PrivacyPublicationInput
    "Board type"
    boardType: String!
    "Climb UUID"
    climbUuid: String!
    "Instagram or TikTok video URL"
    link: String!
    "Optional angle the video was climbed at"
    angle: Int
    "Optional tick UUID this beta video belongs to"
    tickUuid: ID
    """
    The caller says this is a video of their own climbing. Without a tickUuid it
    then goes on their send of the climb, when they have exactly one that is
    public and has no video link yet. Leave it out for anybody else's video.
    """
    isOwnVideo: Boolean
  }
`;

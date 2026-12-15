import { ascentFeedTypeDefs } from './ascent-feed';

export const activityFeedTypeDefs = /* GraphQL */ `
  input CrewFeedInput {
    cursor: String
    limit: Int
    """
    IANA zone the per-setter day boundary is drawn in (e.g. "Australia/Sydney").
    A climb published at 23:00 local belongs to that local day, not to whatever
    UTC calls it. Defaults to UTC when absent or unrecognised.
    """
    timeZone: String
    """
    Opt in to CrewClimbGroupItem. Off by default: a client that predates the
    member has no fragment for it, so the item would arrive as a bare __typename
    and crash its feed list. An unasked client gets one CrewClimbItem per climb.
    """
    groupClimbs: Boolean
  }

  type CrewSessionItem {
    id: ID!
    occurredAt: String!
    session: SessionFeedItem!
  }

  type CrewClimbItem {
    id: ID!
    occurredAt: String!
    climb: ActivityFeedItem!
  }

  """
  Several climbs one setter published on one local day, newest first.

  Sent only when the client asked with CrewFeedInput.groupClimbs, and only for
  two or more climbs — a lone climb stays a CrewClimbItem. An unasked client
  gets one CrewClimbItem per climb instead, because a client that predates this
  member does not ignore it: with no fragment for it the item arrives as a bare
  __typename and its feed list throws on the missing payload.
  """
  type CrewClimbGroupItem {
    id: ID!
    "When the newest climb in the group was published."
    occurredAt: String!
    "At most 10, newest first. totalCount says how many there really are."
    climbs: [ActivityFeedItem!]!
    "Every climb in the group, including the ones past the 10-climb cap."
    totalCount: Int!
  }

  union CrewFeedItem = CrewSessionItem | CrewClimbItem | CrewClimbGroupItem

  type CrewFeedResult {
    items: [CrewFeedItem!]!
    cursor: String
    hasMore: Boolean!
  }

  ${ascentFeedTypeDefs}

  """
  An ascent from a followed user, enriched with user and climb data.
  """
  type FollowingAscentFeedItem {
    "Tick UUID"
    uuid: ID!
    "User who climbed"
    userId: ID!
    "Display name of the user"
    userDisplayName: String
    "Avatar URL of the user"
    userAvatarUrl: String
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
    "Board angle"
    angle: Int!
    "Whether climb was mirrored"
    isMirror: Boolean!
    "Result of the attempt"
    status: String!
    "Number of attempts"
    attemptCount: Int!
    "Quality rating"
    quality: Int
    "Raw quality, or the climber's synced star rating for this climb and angle when the tick has none. Sends and flashes only. Null if the resolver doesn't compute it."
    effectiveQuality: Int
    "Difficulty rating"
    difficulty: Int
    "Human-readable difficulty name"
    difficultyName: String
    "Whether this is a benchmark climb"
    isBenchmark: Boolean!
    "Whether matching is disallowed on this climb"
    isNoMatch: Boolean!
    "Comment"
    comment: String!
    "When climbed (ISO 8601)"
    climbedAt: String!
    "Encoded hold frames for thumbnail display"
    frames: String
    # Social aggregates are only populated by resolvers that opt-in to the
    # tick comment / vote joins (e.g. \`followingClimbAscents\`). They are
    # nullable here so adapter paths like activity-feed or the paginated
    # \`followingAscentsFeed\` / \`globalAscentsFeed\` don't have to compute or
    # fake counts they don't need.
    "Number of upvotes (likes) on this tick. Null if the resolver doesn't compute it."
    upvotes: Int
    "Number of downvotes on this tick. Null if the resolver doesn't compute it."
    downvotes: Int
    "Number of (non-deleted) comments on this tick. Null if the resolver doesn't compute it."
    commentCount: Int
    "The climb revision this was logged against. 1 on a climb nobody has edited; null when it is not known (imports, and logs older than the field). Populated by followingClimbAscents; null on the paginated feeds."
    climbRevision: Int
    "Always null. Revision history was retired, so no log is marked as made on an earlier version."
    climbCurrentRevision: Int @deprecated(reason: "Climb revision history was retired. Always null.")
  }

  """
  Input for following ascents feed pagination.
  """
  input FollowingAscentsFeedInput {
    "Maximum number of items to return"
    limit: Int
    "Number of items to skip"
    offset: Int
  }

  """
  Paginated feed of ascents from followed users.
  """
  type FollowingAscentsFeedResult {
    "List of feed items"
    items: [FollowingAscentFeedItem!]!
    "Total count for pagination"
    totalCount: Int!
    "Whether more items are available"
    hasMore: Boolean!
  }

  """
  Input for fetching followed users' ticks on a specific climb.
  """
  input FollowingClimbAscentsInput {
    "Board type (kilter, tension, moonboard, spray, ...)"
    boardType: String!
    "Climb UUID"
    climbUuid: String!
  }

  """
  How many followed climbers logged a climb at one angle.
  """
  type FollowingClimbAscentsAngleCount {
    "Board angle"
    angle: Int!
    "Followed climbers with at least one log at this angle, any status"
    climberCount: Int!
    "Followed climbers with at least one flash or send at this angle"
    senderCount: Int!
  }

  """
  Counts over every log from followed climbers on a climb. Not bound by the
  100-row cap on the list.
  """
  type FollowingClimbAscentsSummary {
    "Followed climbers with at least one log, any angle, any status"
    climberCount: Int!
    "Followed climbers with at least one flash or send, any angle"
    senderCount: Int!
    "One entry per angle that has a log, ascending. Angles with none are absent."
    byAngle: [FollowingClimbAscentsAngleCount!]!
  }

  """
  The 100 most recent logs, plus counts that cover all of them
  """
  type FollowingClimbAscentsResult {
    "Newest first, one row per log, every angle, attempts included. At most 100."
    items: [FollowingAscentFeedItem!]!
    "Whether more than 100 logs exist. There is no way to page to them."
    hasMore: Boolean!
    "Counts across all logs, including the ones past the cap"
    summary: FollowingClimbAscentsSummary!
  }

  """
  Input for one page of everyone's logs on a climb.
  """
  input ClimbLogsInput {
    "Board type (kilter, tension, moonboard, spray, ...)"
    boardType: String!
    "Climb UUID"
    climbUuid: String!
    "Only logs at this angle. Omit for every angle."
    angle: Int
    "Only logs with a non-empty note."
    withNotes: Boolean
    "Only flashes and sends."
    sendsOnly: Boolean
    "Signed-in callers only: drop the caller's own logs and logs by people they follow. Ignored when anonymous."
    excludeFollowed: Boolean
    "One row per climber: their newest log that passes the filters above."
    latestPerClimber: Boolean
    "1 to 50, default 20"
    limit: Int
    "Opaque keyset cursor from the previous page"
    cursor: String
  }

  """
  One climber's log on a climb, as the public per-climb list returns it.
  """
  type ClimbLogItem {
    "Tick UUID"
    uuid: ID!
    "User who logged it"
    userId: ID!
    "Display name of the user"
    userDisplayName: String
    "Avatar URL of the user"
    userAvatarUrl: String
    "UUID of the climb the log is stored under"
    climbUuid: String!
    "Board type"
    boardType: String!
    "Board angle"
    angle: Int!
    "Whether the climb was mirrored"
    isMirror: Boolean!
    "flash, send or attempt"
    status: String!
    "Number of tries"
    attemptCount: Int!
    "Star rating given on the log itself"
    quality: Int
    "Raw quality, or the climber's synced star rating for this climb and angle when the log has none. Sends and flashes only."
    effectiveQuality: Int
    "Personal grade id, null when none was given"
    difficulty: Int
    "The climber's note, empty when there is none"
    comment: String!
    "When the climb was logged"
    climbedAt: String!
    "The climb revision this was logged against. 1 on a climb nobody has edited; null when it is not known (imports, and logs older than the field)."
    climbRevision: Int
    "Always null. Revision history was retired, so no log is marked as made on an earlier version."
    climbCurrentRevision: Int @deprecated(reason: "Climb revision history was retired. Always null.")
  }

  """
  One page of logs on a climb, newest first.
  """
  type ClimbLogsResult {
    "Newest first (climbed at, then id)"
    items: [ClimbLogItem!]!
    "Pass back as input.cursor for the next page. Null on the last page."
    cursor: String
    "Whether another page exists"
    hasMore: Boolean!
  }

  # ============================================
  # Materialized Activity Feed Types
  # ============================================

  enum ActivityFeedItemType {
    ascent
    new_climb
    comment
    proposal_approved
    session_summary
  }

  """
  A materialized activity feed item.
  """
  type ActivityFeedItem {
    "Feed item ID"
    id: ID!
    "Type of activity"
    type: ActivityFeedItemType!
    "Entity type this item relates to"
    entityType: SocialEntityType!
    "Entity ID"
    entityId: String!
    "Board UUID (for board-scoped filtering)"
    boardUuid: String
    "Actor user ID"
    actorId: String
    "Actor display name"
    actorDisplayName: String
    "Actor avatar URL"
    actorAvatarUrl: String
    "Name of the climb"
    climbName: String
    "UUID of the climb"
    climbUuid: String
    "Board type (kilter, tension, moonboard)"
    boardType: String
    "Layout ID"
    layoutId: Int
    "Board geometry for this climb, including its compatible size"
    renderBoard: RenderBoardConfig
    "Grade name"
    gradeName: String
    "Ascent status (flash, send, attempt)"
    status: String
    "Board angle"
    angle: Int
    "Encoded hold frames for thumbnail"
    frames: String
    "Setter notes shown in the play drawer"
    description: String
    "Authored playback pace (ms) for a multi-frame climb"
    framesPace: Int
    "Setter username"
    setterUsername: String
    "Comment body preview"
    commentBody: String
    "Whether climb was mirrored"
    isMirror: Boolean
    "Whether this is a benchmark climb"
    isBenchmark: Boolean
    "Whether matching is disallowed on this climb"
    isNoMatch: Boolean
    "Difficulty rating"
    difficulty: Int
    "Human-readable difficulty name"
    difficultyName: String
    "Quality rating"
    quality: Int
    "Community ascent count for this climb at its resolved angle"
    ascensionistCount: Int
    "Blended community star average (1-5) at the resolved angle"
    qualityAverage: Float
    "Number of attempts"
    attemptCount: Int
    "User comment on the ascent"
    comment: String
    "Number of comments on the social entity"
    commentCount: Int
    "When this feed item was created (ISO 8601)"
    createdAt: String!
    "JSON-encoded metadata for type-specific data (e.g., session summary stats)"
    metadata: String
  }

  """
  Cursor-based paginated activity feed result.
  """
  type ActivityFeedResult {
    "List of feed items"
    items: [ActivityFeedItem!]!
    "Cursor for next page"
    cursor: String
    "Whether more items are available"
    hasMore: Boolean!
  }

  """
  Input for activity feed queries.
  """
  input ActivityFeedInput {
    "Cursor from previous page"
    cursor: String
    "Maximum number of items to return"
    limit: Int
    "Filter by board UUID"
    boardUuid: String
    "Filter sessions where this user is a participant"
    userId: String
    "Restrict results to users followed by the authenticated viewer"
    followingOnly: Boolean
    "Include daily activity cards for user, followed-user, or board scopes, covering readable logs outside listed sessions"
    includeDailyHighlights: Boolean
  }

  """
  Input for the global comment feed query.
  """
  input GlobalCommentFeedInput {
    "Cursor from previous page"
    cursor: String
    "Maximum number of comments to return"
    limit: Int
    "Filter by board UUID"
    boardUuid: String
  }

  # ============================================
  # Session-Grouped Feed Types
  # ============================================

  """
  A participant in a climbing session.
  """
  type SessionFeedParticipant {
    userId: ID!
    displayName: String
    avatarUrl: String
    sends: Int!
    flashes: Int!
    attempts: Int!
  }

  """
  Grade distribution item with flash/send/attempt breakdown.
  """
  type SessionGradeDistributionItem {
    grade: String!
    flash: Int!
    send: Int!
    attempt: Int!
  }

  """
  A highlighted tick used by session feed cards.
  """
  type SessionFeedTickHighlight {
    uuid: ID!
    userId: String!
    climbUuid: String!
    climbName: String
    boardType: String!
    layoutId: Int
    "Board configuration to draw this tick on. Populated by the session feed."
    renderBoard: RenderBoardConfig
    angle: Int!
    status: String!
    attemptCount: Int!
    difficulty: Int
    difficultyName: String
    "Boardsesh grade on the shared difficulty scale for this tick's climb at its angle. Null when no grade row exists. Use boardseshConfidence to distinguish trusted, setter-only, and projected values."
    boardseshDifficulty: Float
    "Boardsesh grade confidence tier ('confirmed' | 'provisional' | 'setter_only' | 'cross_angle_estimate' | 'moonboard_angle_estimate' | 'moonboard_wide_angle_estimate'). All three estimate tiers are for an angle nobody has climbed and are not ascent-backed. Null when no grade row exists."
    boardseshConfidence: String
    quality: Int
    isMirror: Boolean!
    isBenchmark: Boolean!
    isNoMatch: Boolean!
    "Structured climb characteristics (e.g. 'no_match', 'method_footless'). Decode with @boardsesh/shared-schema helpers (isNoMatch / getMoonBoardMethod)."
    characteristics: [String!]
    comment: String
    frames: String
    setterUsername: String
    climbedAt: String!
  }

  """
  A beta video paired with the tick it represents in a session feed card.
  """
  type SessionFeedBetaHighlight {
    tick: SessionFeedTickHighlight!
    betaLink: BetaLink!
  }

  """
  A session feed card representing a group of ticks from a climbing session.
  """
  type SessionFeedItem {
    sessionId: ID!
    sessionType: String!
    sessionName: String
    ownerUserId: ID
    participants: [SessionFeedParticipant!]!
    totalSends: Int!
    totalFlashes: Int!
    totalAttempts: Int!
    tickCount: Int!
    gradeDistribution: [SessionGradeDistributionItem!]!
    boardTypes: [String!]!
    hardestGrade: String
    hardestSend: SessionFeedTickHighlight
    featuredBeta: SessionFeedBetaHighlight
    socialEntityType: SocialEntityType!
    socialEntityId: String!
    firstTickAt: String!
    lastTickAt: String!
    durationMinutes: Int
    goal: String
    notes: String
    upvotes: Int!
    downvotes: Int!
    voteScore: Int!
    commentCount: Int!
  }

  """
  Paginated session-grouped feed result.
  """
  type SessionFeedResult {
    sessions: [SessionFeedItem!]!
    cursor: String
    hasMore: Boolean!
  }

  """
  An individual tick within a session detail view.
  """
  type SessionDetailTick {
    uuid: ID!
    userId: String!
    climbUuid: String!
    climbName: String
    boardType: String!
    layoutId: Int
    "Board configuration to draw this tick on. Populated by the session detail query."
    renderBoard: RenderBoardConfig
    angle: Int!
    status: String!
    attemptCount: Int!
    difficulty: Int
    difficultyName: String
    "Boardsesh grade on the shared difficulty scale for this tick's climb at its angle. Null when no grade row exists. Use boardseshConfidence to distinguish trusted, setter-only, and projected values."
    boardseshDifficulty: Float
    "Boardsesh grade confidence tier ('confirmed' | 'provisional' | 'setter_only' | 'cross_angle_estimate' | 'moonboard_angle_estimate' | 'moonboard_wide_angle_estimate'). All three estimate tiers are for an angle nobody has climbed and are not ascent-backed. Null when no grade row exists."
    boardseshConfidence: String
    quality: Int
    isMirror: Boolean!
    isBenchmark: Boolean!
    isNoMatch: Boolean!
    "Structured climb characteristics (e.g. 'no_match', 'method_footless'). Decode with @boardsesh/shared-schema helpers (isNoMatch / getMoonBoardMethod)."
    characteristics: [String!]
    comment: String
    frames: String
    setterUsername: String
    climbedAt: String!
    upvotes: Int!
    "Total attempts (sum of attemptCount) since last successful ascent by this user on this climb"
    totalAttempts: Int
    "Stored beta videos attached to this climb, batched with the session detail (no live enrichment). Populated by the session-detail query; absent on other selections that reuse this type (e.g. the live SessionStatsUpdated subscription)."
    betaLinks: [BetaLink!]
  }

  """
  Full detail for a single session, including all ticks.
  """
  type SessionDetail {
    sessionId: ID!
    sessionType: String!
    sessionName: String
    ownerUserId: ID
    participants: [SessionFeedParticipant!]!
    totalSends: Int!
    totalFlashes: Int!
    totalAttempts: Int!
    tickCount: Int!
    gradeDistribution: [SessionGradeDistributionItem!]!
    boardTypes: [String!]!
    hardestGrade: String
    firstTickAt: String!
    lastTickAt: String!
    durationMinutes: Int
    goal: String
    notes: String
    ticks: [SessionDetailTick!]!
    upvotes: Int!
    downvotes: Int!
    voteScore: Int!
    commentCount: Int!
    healthKitWorkoutId: String
  }
`;

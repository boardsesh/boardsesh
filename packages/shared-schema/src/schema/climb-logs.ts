export const climbLogsTypeDefs = /* GraphQL */ `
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
    """
    Signed-in callers only: climbers who sent the same climbs as the caller on
    this board, most shared sends first, one row each. One page and no cursor.
    Empty when signed out and on spray walls.
    """
    likeMe: Boolean
    "1 to 50, default 20"
    limit: Int
    "Opaque keyset cursor from the previous page. Ignored with likeMe."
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
    "Likes on this log"
    upvotes: Int!
    "The caller's own like: 1 when they liked it, else 0"
    userVote: Int!
    "Replies on this log that the caller may read"
    commentCount: Int!
    "Climbs both this climber and the caller have sent on this board. Only set with input.likeMe."
    sharedSends: Int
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
    "How many climbers have a log that passes the filters. Null past the first page, with likeMe, and when the count could not be read in time."
    climberCount: Int
  }
`;

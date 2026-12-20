export const logbookSessionsTypeDefs = /* GraphQL */ `
  """
  A session as the Logbook's group header sees it: one climber's part of it.
  Sent beside a page of userAscentsFeed or userGroupedAscentsFeed for every
  session that page's rows carry a sessionId for. Counts cover the whole
  session, not the page and not the feed's filters, but only this climber's
  ticks that the viewer may read: never the crew's ticks, never hidden ones.
  See docs/product/logbook-sessions.md.
  """
  type LogbookSession {
    "The session's id, the same value as AscentFeedItem.sessionId on its rows."
    sessionId: ID!
    "'explicit' when someone pressed Start, 'inferred' when built from a run of ticks."
    origin: String!
    "True only on the climber's own logbook, for a started session that has not ended."
    isLive: Boolean!
    "True when the viewer created the session (inferred sessions belong to their climber): the same rule updateSession applies."
    viewerCanEdit: Boolean!
    "The logbook owner is a current member of this completed session."
    viewerCanShareArtwork: Boolean!
    "The session's name, when someone named it."
    name: String
    "The climber's first readable tick in the session (ISO 8601, UTC)."
    firstTickAt: String!
    "The climber's last readable tick in the session (ISO 8601, UTC)."
    lastTickAt: String!
    "Minutes from firstTickAt to lastTickAt. Null when they are the same minute."
    durationMinutes: Int
    "Distinct board types of the climber's ticks in the session."
    boardTypes: [String!]!
    "Each counted tick's wall as its row reads it (boardDisplayName, else the climb's layout name), deduplicated. No angle."
    wallLabels: [String!]!
    "Climbers with a tick the viewer may see in the session, this climber included."
    participantCount: Int!
    "Distinct climb + angle + mirror the climber logged in the session."
    climbCount: Int!
    "The climber's readable ticks in the session."
    tickCount: Int!
    "Sends and flashes among them."
    totalSends: Int!
    "Flashes among them."
    totalFlashes: Int!
    "Label of the hardest send (logged grade, else consensus). Null with no send."
    hardestGrade: String
    "Difficulty id of the hardest send. Null with no send."
    hardestDifficulty: Int
    "High-fives on the session."
    upvotes: Int!
    "Comments on the session the viewer may read."
    commentCount: Int!
  }

  extend type AscentFeedItem {
    """
    The session this tick was logged in. Only userAscentsFeed and
    userGroupedAscentsFeed fill it. Null when the tick has no session, and on
    another climber's logbook when the viewer may not see that session listed
    (a session id is its invite link). The page's sessions[] then has no summary
    for it either.
    """
    sessionId: ID
    """
    The service this tick was imported from, as a board type ('kilter',
    'tension', 'moonboard', …). Null for a tick logged in Boardsesh. Only the
    two Logbook feeds fill it, and only on the climber's own logbook.
    """
    importedFrom: String
  }

  extend type AscentFeedResult {
    "Summaries of the sessions this page's items carry, newest last tick first."
    sessions: [LogbookSession!]!
  }

  extend type GroupedAscentFeedResult {
    "Summaries of the sessions this page's group items carry, newest last tick first."
    sessions: [LogbookSession!]!
  }
`;

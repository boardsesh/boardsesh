export const contributionsTypeDefs = /* GraphQL */ `
  """
  What a history group counts, the same names as the app's history model
  (@boardsesh/contribution-points): other climbers' sends of your climbs, your
  first beta, your stars on climbs you sent, and climbers you invited.
  """
  enum ContributionKindGroup {
    sends
    firstBeta
    ratings
    referral
  }

  """
  Why points were taken back, as the earner may see it: the history model's
  HistoryReason. The stored revoke reason never leaves the server. A cause
  that is another climber's choice (their send deleted, made private, or their account closed)
  always reads sendRemoved; the specific send reasons appear only on your own
  sends. An invite that stops counting always reads inviteRemoved.
  """
  enum ContributionHistoryReason {
    sendRemoved
    sendDeleted
    sendPrivate
    climbHidden
    climbDraft
    videoRemoved
    inviteRemoved
    corrected
  }

  """
  The signed-in climber's contribution points (#8409): points earned when other
  climbers use their work. Private to the climber. See
  docs/product/contribution-points.md.
  """
  type ContributionStanding {
    "Live setting + help points, plus community points once you have 5 counted signups."
    lifetimePoints: Int!
    "Points from other climbers' sends of your climbs."
    settingPoints: Int!
    "Points from your beta and your ratings (karma)."
    helpPoints: Int!
    "Points from climbers you invited. 0 until you have 5 counted signups."
    communityPoints: Int!
    "Live points earned this UTC month (server time)."
    pointsThisMonth: Int!
    "Your rung. Null below the first rung (10 points): there is no rung 0."
    rung: Int
    "Points at which your current rung starts. Null below the first rung."
    rungFloor: Int
    "Points at which the next rung starts."
    nextRungAt: Int!
    """
    YYYY-MM-DD (UTC): the day points start, 14 days after the account was made.
    Null once the account is 14 days old.
    """
    pointsStartOn: String
  }

  "The climb a history group is about: enough to name it, draw it and open it."
  type ContributionClimbSummary {
    uuid: ID!
    boardType: String!
    "Null when the climb has no name."
    name: String
    "Encoded holds. Null when the catalogue has none."
    frames: String
    layoutId: Int!
  }

  """
  One row of the points history: the rows of one period, climb and kind group
  that were all live, or all taken back for the same reason. Never names or
  points to the climber whose action caused it.
  """
  type ContributionHistoryGroup {
    "YYYY-MM-DD (UTC day of the server time the points were earned), or YYYY-MM for referral groups."
    period: String!
    kind: ContributionKindGroup!
    """
    The group's one climb, when you may read it. Null for a group over several
    climbs (ratings, referrals) and for a climb you may no longer read, such as
    one its setter pulled back to drafts.
    """
    climb: ContributionClimbSummary
    "True when the group's one climb exists but you may not read it: show it as 'A climb'."
    unreadableClimb: Boolean!
    "The board type every row shares, else null."
    boardType: String
    "The angle every row shares, else null."
    angle: Int
    "Sends, climbs (ratings) or invited climbers, by kind."
    count: Int!
    points: Int!
    revoked: Boolean!
    "Set exactly when revoked is true."
    revokeReason: ContributionHistoryReason
  }

  "A page of the points history, newest period first."
  type ContributionHistoryPage {
    groups: [ContributionHistoryGroup!]!
    "Pass as after to read the next page. Null on the last page."
    cursor: String
    hasMore: Boolean!
  }

  extend type Query {
    "Your contribution points. Null when signed out or while the contribution-points server flag is off."
    myContributionStanding: ContributionStanding
    """
    Your points history, grouped (period, climb, kind, taken back, reason).
    Only ever your own: there is no user argument. Null when signed out or while
    the contribution-points server flag is off. first is clamped to 1..50.
    """
    myContributionHistory(first: Int = 30, after: String): ContributionHistoryPage
  }
`;

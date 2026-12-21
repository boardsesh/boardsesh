export const contributionsTypeDefs = /* GraphQL */ `
  """
  What a history group counts, the same names as the app's history model
  (HistoryKindGroup in @boardsesh/contribution-points). Scarce rating bonuses
  fold into their field's group.
  """
  enum ContributionKindGroup {
    "A week you climbed. One per ISO week."
    activeWeek
    "Climbs you sent for the first time."
    firstSends
    "The strength bonus on your hardest new sends."
    strength
    "Climbs you rated for quality."
    ratingQuality
    "Climbs you rated for grade."
    ratingGrade
    "The first beta video on a climb."
    betaFirst
    "The first beta video at an angle where at least 5 climbers other than the setter had already sent the climb."
    betaWanted
    "Another video on a climb that already had beta."
    betaAlternative
    "Your climb sent by one of its first 10 climbers."
    settingEarly
    "Your climb sent by one of its 11th to 50th climbers."
    settingLater
    "A climber you invited became active in their first week."
    referralActivation
    "A climber you invited came back."
    referralRetention
  }

  "How long a history group's period is."
  enum ContributionHistoryPeriodKind {
    "A UTC day: period is YYYY-MM-DD."
    day
    "An ISO week: period is its Monday, YYYY-MM-DD."
    week
    """
    A lifetime group, shown as "All time": period is "all". Only invite
    (referral) groups, which never carry a date: a date would reveal when an
    invited climber joined.
    """
    all
  }

  """
  Why points were taken back, as the earner may see it: the history model's
  HistoryReason. The stored revoke reason never leaves the server. A cause
  that is another climber's choice (their send deleted, made private, or their
  account closed) always reads sendRemoved; the specific send reasons appear
  only on your own climbing, ratings and beta. An invite that stops counting
  always reads inviteRemoved.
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
  The signed-in climber's contribution points (#8409): points for climbing,
  setting, helping and inviting, which together place you on a rung. Private
  to the climber. See docs/product/contribution-points.md.
  """
  type ContributionStanding {
    """
    Climbing + setting + help points, plus community points once you have 5
    counted signups. The rung is placed on this total.
    """
    lifetimePoints: Int!
    "Points from your own climbing: active weeks, first sends and the strength bonus. Rung only."
    climbingPoints: Int!
    "Points from other climbers sending your climbs. Rung only."
    settingPoints: Int!
    "Karma (#8422): points from your ratings and beta. Counts toward the rung too."
    helpPoints: Int!
    "Points from climbers you invited. Rung only. 0 until you have 5 counted signups."
    communityPoints: Int!
    """
    Live points of this UTC month (server time), counted the same way as
    lifetimePoints and filed by history period: an active week counts in the
    month of its Monday. Equals the live points of this month's history
    groups. Invite points are left out: invite groups are lifetime groups and
    sit under All time, never in a month.
    """
    pointsThisMonth: Int!
    "Your rung. Null below the first rung: there is no rung 0."
    rung: Int
    "Points at which your current rung starts. Null below the first rung."
    rungFloor: Int
    "Points at which the next rung starts."
    nextRungAt: Int!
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
    """
    YYYY-MM-DD: the UTC day of the server time the points were earned, or the
    ISO week's Monday for activeWeek. "all" for referral groups, which are
    lifetime groups and come first on the first page.
    """
    period: String!
    periodKind: ContributionHistoryPeriodKind!
    kind: ContributionKindGroup!
    """
    The group's one climb, when you may read it. Null for a group over several
    climbs (first sends, strength or ratings of one day), for referrals, and
    for a climb you may no longer read, such as one its setter pulled back to
    drafts.
    """
    climb: ContributionClimbSummary
    "True when the group's one climb exists but you may not read it: show it as 'A climb'."
    unreadableClimb: Boolean!
    "The board type every row shares, else null."
    boardType: String
    "The angle every row shares, else null."
    angle: Int
    """
    By kind: weeks (activeWeek), climbs (first sends, strength, ratings),
    climbers (setting), videos (beta) or invited climbers (referrals).
    """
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

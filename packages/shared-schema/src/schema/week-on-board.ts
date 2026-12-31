export const weekOnBoardTypeDefs = /* GraphQL */ `
  # ============================================
  # This week on your board: Trending and New
  # ============================================

  """
  How far a list had to look to find 3 climbs. New starts at MONTH_AT_LEVEL.
  """
  enum WeekOnBoardStep {
    "The last 7 days, at the climber's level"
    WEEK_AT_LEVEL
    "The last 28 days (New: set in the last 30 days), at the climber's level"
    MONTH_AT_LEVEL
    "The same, at every grade. Also where a climber without a level on the board starts."
    MONTH_ALL_GRADES
  }

  enum WeekOnBoardCountKind {
    "Climbers who logged it in Boardsesh, sends and tries"
    CLIMBERS
    "Ascents in every app. One climber can be several, so never call them climbers."
    ASCENTS
  }

  enum WeekOnBoardTag {
    "They logged it and never sent it. This goes before the tags about its grade."
    YOUR_PROJECT
    IN_YOUR_RANGE
    A_STEP_UP
    "At the V grade of their hardest send, above their range. Trending has 2 of these at most."
    AT_YOUR_BEST
  }

  enum WeekOnBoardGradeSource {
    "The crowd grade, from enough climbers to go by"
    CROWD
    "The grade it was set with: nobody has an ascent at that angle yet"
    SETTER
    "The grade in the board's own catalogue, which its climbers' votes can have moved"
    CATALOGUE
  }

  """
  Why a climb is on Trending or New.
  """
  type WeekOnBoardReason {
    climbUuid: ID!
    "True on New, false on Trending."
    isNew: Boolean!
    countKind: WeekOnBoardCountKind!
    "In the 7 or 28 days of the list's step. On New, all its ascents so far."
    count: Int!
    "What is usual for the climb over that many days. Null on New."
    usualCount: Float
    "How many of count sent it"
    sends: Int!
    "When it was first climbed, at any angle"
    firstAscentAt: String
    "The angle most of them climbed it at. The grade is the one at this angle."
    topAngle: Int!
    "Difficulty id. Null when nobody has graded it."
    grade: Int
    gradeSource: WeekOnBoardGradeSource
    "Null for a climb outside their grades, on a list with every grade."
    tag: WeekOnBoardTag
    "Set by somebody the climber follows. Such a climb is on New before it has 3 ascents."
    isSetterFollowed: Boolean!
    "How many climbers they follow logged it, at any time. Only logs they may see."
    followedClimberCount: Int!
    "Up to 3 of those, latest log first"
    followedClimbers: [ClimbVideoClimber!]!
  }

  type WeekOnBoardClimb {
    "Hydrated at topAngle"
    climb: Climb!
    reason: WeekOnBoardReason!
  }

  type WeekOnBoardGrades {
    "Lowest difficulty id"
    minGrade: Int!
    "Highest difficulty id"
    maxGrade: Int!
  }

  type WeekOnBoardList {
    "Null when no step found 3 climbs, or when the board has no counts yet. climbs is empty then."
    step: WeekOnBoardStep
    "The grades the list was cut to: the climber's level, on Trending with one V grade up. Null when it holds every grade."
    grades: WeekOnBoardGrades
    "All climbs on the list. The playlist pages through the first 500 or so of them. New can count a climb hidden in the last hour until its page is read."
    totalCount: Int!
    climbs: [WeekOnBoardClimb!]!
  }

  type WeekOnBoard {
    "The climber's own level on the board. Null when they have none there."
    level: BoardLevel
    "Climbs with at least twice their usual climbers, set more than 30 days ago"
    trending: WeekOnBoardList!
    "Climbs set in the last 30 days, most ascents first"
    new: WeekOnBoardList!
  }

  """
  Input for weekOnBoard.
  """
  input WeekOnBoardInput {
    "A board the climber owns or follows. Any type but a spray wall."
    boardUuid: ID!
    "One of the board's sizes, when they browse it at another one"
    sizeId: Int
    "The angle they climb it at. Only a MoonBoard's lists depend on it."
    angle: Int
    "Climbs per list, 1 to 20"
    limit: Int = 3
  }

  extend type Query {
    """
    What is being climbed on one of the climber's boards, for Home. Climbs they sent
    are left out, their projects stay. Both lists are empty when the board can't be used.
    The full lists are smartPlaylist RECOMMENDED_TRENDING and RECOMMENDED_FRESH.
    Requires authentication.
    """
    weekOnBoard(input: WeekOnBoardInput!): WeekOnBoard!
  }
`;

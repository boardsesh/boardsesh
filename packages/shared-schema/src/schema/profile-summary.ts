// The Profile tab summary (epic #8682). Every type mirrors one builder output in
// `@boardsesh/profile-stats` (`packages/shared/profile-stats/src/summary/`), so
// the server and any client building from local ticks read the same shape.
export const profileSummaryTypeDefs = /* GraphQL */ `
  "What a Profile summary covers: one local month, one local calendar year, or everything."
  enum ProfileSummaryPeriod {
    month
    year
    allTime
  }

  "A monthly recap built from the month's own ticks (full) or from the latest sends of all time (soFar)."
  enum ProfileRecapKind {
    full
    soFar
  }

  input ProfileSummaryInput {
    period: ProfileSummaryPeriod!
    "YYYY-MM, read when period is month. Missing means the viewer's current local month."
    month: String
    "Read when period is year. Missing means the viewer's current local year."
    year: Int
    "One board type. Missing means every board."
    boardType: String
    "One layout of boardType. Ignored without boardType."
    layoutId: Int
    """
    IANA zone the months, days and weeks are read in (e.g. "Australia/Sydney"),
    so a send at 23:30 local on the 31st belongs to that month. Defaults to UTC
    when absent or unrecognised.
    """
    timeZone: String
  }

  "A grade with the board it was set on: MoonBoard labels its difficulty ids its own way."
  type ProfileGradeRef {
    difficulty: Int!
    boardType: String!
  }

  "The scope the summary actually covers, and what the scope menu can offer."
  type ProfileSummaryScope {
    period: ProfileSummaryPeriod!
    "YYYY-MM when period is month."
    month: String
    "The year when period is year."
    year: Int
    requestedPeriod: ProfileSummaryPeriod!
    requestedMonth: String
    requestedYear: Int
    "The requested month or year had no send on the chosen board, so the summary covers all time."
    fellBackToAllTime: Boolean!
    "Null means every board."
    boardType: String
    "Null means every layout of boardType."
    layoutId: Int
    "Local months with a send on the chosen board, newest first (YYYY-MM)."
    availableMonths: [String!]!
    "Local years with a send on the chosen board, newest first."
    availableYears: [Int!]!
    "The zone the days were read in: the requested one, or UTC."
    timeZone: String!
  }

  type ProfileHeroParams {
    "Distinct climbs sent in what the summary covers."
    sends: Int!
    "YYYY-MM: the summary's month, or for a soFar sentence the month that had no send."
    month: String
    year: Int
    hardest: ProfileGradeRef
  }

  "The sentence at the top of the Profile, as an i18n key (hero.self.month, hero.other.soFarUngraded, ...) and its parameters."
  type ProfileHeroSentence {
    key: String!
    params: ProfileHeroParams!
  }

  type ProfileSummaryTotals {
    "Every tick in scope, attempts included."
    ticks: Int!
    "Distinct climbs sent (flash or send), whatever the angle."
    sends: Int!
    "Distinct climbs with a flash."
    flashes: Int!
    sessions: Int!
    "Distinct local days with any tick."
    climbingDays: Int!
    "The hardest graded send, the latest one on a tie."
    hardest: ProfileGradeRef
    "Some tick in scope was imported rather than logged in Boardsesh. Null unless the viewer is the profile's owner."
    hasImportedTicks: Boolean
  }

  "One row of the scope menu's board list: sends and ticks per board type and layout in the resolved period."
  type ProfileBoardCount {
    boardType: String!
    layoutId: Int
    sends: Int!
    ticks: Int!
  }

  type ProfileAngleCount {
    angle: Int!
    sends: Int!
    ticks: Int!
  }

  "Distinct climbs sent at one grade; flashes is the part of sends that was flashed."
  type ProfileGradePyramidRow {
    difficulty: Int!
    sends: Int!
    flashes: Int!
  }

  "One climb at one angle on the top-sends shelf, with what a board thumbnail needs to draw it."
  type ProfileTopSend {
    boardType: String!
    layoutId: Int
    climbUuid: String!
    climbName: String
    angle: Int!
    isMirror: Boolean!
    "The hardest grade it was sent at."
    difficulty: Int!
    "flash or send."
    status: TickStatus!
    "ISO 8601 instant of the send shown."
    climbedAt: String!
    "Local date of the send shown, YYYY-MM-DD."
    date: String!
    "Hold frames of the climb. Null when the climb row is gone or hidden from the viewer."
    frames: String
    "The board to draw it on: the board it was logged on, else the climber's own board it fits."
    renderBoard: RenderBoardConfig
  }

  "One local month of the month-by-month series and the climbing-days calendar."
  type ProfileMonthEntry {
    month: String!
    sends: Int!
    flashes: Int!
    ticks: Int!
    hardest: ProfileGradeRef
    "Local dates with any tick, oldest first (YYYY-MM-DD)."
    climbingDays: [String!]!
  }

  "One send in a recap session."
  type ProfileRecapTile {
    difficulty: Int
    status: TickStatus!
    boardType: String!
  }

  type ProfileRecapSession {
    "Opaque, stable within one response."
    key: String!
    date: String!
    startedAt: String!
    ticks: Int!
    tiles: [ProfileRecapTile!]!
  }

  type ProfileRecap {
    month: String!
    kind: ProfileRecapKind!
    totals: ProfileSummaryTotals!
    grades: [ProfileGradePyramidRow!]!
    topSend: ProfileTopSend
    sessions: [ProfileRecapSession!]!
  }

  "Everything the Profile tab draws for one scope."
  type ProfileSummary {
    scope: ProfileSummaryScope!
    hero: ProfileHeroSentence!
    totals: ProfileSummaryTotals!
    "Every board and layout in the resolved period, whichever is chosen."
    boards: [ProfileBoardCount!]!
    angles: [ProfileAngleCount!]!
    "Hardest grade first, only grades with a send."
    gradePyramid: [ProfileGradePyramidRow!]!
    "At most 12, hardest first."
    topSends: [ProfileTopSend!]!
    monthSeries: [ProfileMonthEntry!]!
    "The month the calendar and the recap describe (YYYY-MM)."
    focusMonth: String
    recap: ProfileRecap
  }

  extend type Query {
    """
    A climber's Profile summary for one scope, computed from the ticks the
    viewer may see (the userTicks rules). Readable without signing in.
    """
    profileSummary(userId: ID!, input: ProfileSummaryInput!): ProfileSummary!
  }
`;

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

  """
  How long a monthly recap is. Both are built from the month's own ticks: full
  from 10 sends, soFar under 10 (a shorter story). Apps from before short
  months told the month read soFar as a story of all time; the name is kept for them.
  """
  enum ProfileRecapKind {
    full
    soFar
  }

  enum ProfileChartComparisonMode {
    trailing
    yearOverYear
  }

  input ProfileChartInput {
    "all, lastYear, lastMonth, lastWeek, today or custom"
    timeframe: String!
    "v-grade, font or both"
    gradeFormat: String!
    comparisonMode: ProfileChartComparisonMode!
    fromDate: String
    toDate: String
    angle: Int
  }

  type ProfileChartKey {
    key: String!
    label: String!
  }

  type ProfileChartSegment {
    key: String!
    label: String!
    value: Int!
  }

  type ProfileChartBar {
    key: String!
    label: String!
    segments: [ProfileChartSegment!]!
  }

  type ProfileChartStack {
    bars: [ProfileChartBar!]!
    legend: [ProfileChartKey!]!
  }

  enum ProfileChartSendType {
    flash
    redpoint
  }

  type ProfileChartSendValue {
    key: ProfileChartSendType!
    label: String!
    value: Int!
  }

  type ProfileChartSendBar {
    key: String!
    label: String!
    values: [ProfileChartSendValue!]!
  }

  type ProfileChartSeries {
    layoutKey: String!
    displayName: String!
    data: [Int!]!
  }

  type ProfileChartPoints {
    weekLabels: [String!]!
    series: [ProfileChartSeries!]!
    totalPoints: Int!
  }

  type ProfileChartDay {
    date: String!
    count: Int!
  }

  type ProfileChartHeatmap {
    weeks: Int!
    startDate: String!
    endDate: String!
    maxCount: Int!
    days: [ProfileChartDay!]!
  }

  type ProfileChartPeriod {
    sends: Int!
    startDate: String!
    endDate: String!
  }

  type ProfileChartComparison {
    mode: ProfileChartComparisonMode!
    current: ProfileChartPeriod!
    previous: ProfileChartPeriod!
    sendsDelta: Int!
    sendsPercentChange: Float
  }

  type ProfileChartGrade {
    label: String!
    difficulty: Int!
  }

  "Aggregates for the Progress and Statistics charts. No log entries or climb identifiers."
  type ProfileCharts {
    activityCount: Int!
    layoutNames: [ProfileChartKey!]!
    weeklyBars: [ProfileChartBar!]
    overviewBars: [ProfileChartBar!]
    aggregatedStackedBars: ProfileChartStack
    aggregatedFlashRedpointBars: [ProfileChartSendBar!]
    vPointsTimeline: ProfileChartPoints
    activityHeatmap: ProfileChartHeatmap
    hardestSend: ProfileChartGrade
    hardestFlash: ProfileChartGrade
    periodComparison: ProfileChartComparison
  }

  input ProfileSummaryInput {
    "Optional Progress chart controls, using the summary board, layout and time zone."
    charts: ProfileChartInput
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
    "Sessions in what the summary covers (totals.sessions), attempt-only ones included."
    sessions: Int!
    "Local days with any tick in what the summary covers (totals.climbingDays)."
    climbingDays: Int!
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
    "Some tick anywhere in the climber's logbook, on any board and date, was imported rather than logged in Boardsesh: the account's answer, the same whatever the scope. Null unless the viewer is the profile's owner."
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

  """
  Distinct climbs sent at one grade on one board; flashes is the part of sends
  that was flashed. Label it on its board's scale: MoonBoard reads id 16 as
  6A/V2 where every other board reads 6a/V3.
  """
  type ProfileGradePyramidRow {
    difficulty: Int!
    "The board the row's sends are on, which decides how its grade reads."
    boardType: String!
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

  "One local ISO week (Monday to Sunday) of the trailing weekly series."
  type ProfileWeekEntry {
    "The week's Monday, YYYY-MM-DD."
    weekStart: String!
    "Distinct climbs sent that week."
    sends: Int!
    "Every tick that week, attempts included."
    ticks: Int!
    "Distinct sessions that week. A session running past Sunday midnight counts in both weeks."
    sessions: Int!
    "Distinct local days with any tick."
    climbingDays: Int!
  }

  "How many weeks of the weekly series had any tick, attempts included."
  type ProfileConsistency {
    activeWeeks: Int!
    "Always 12, the length of weekSeries."
    totalWeeks: Int!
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

  "Whether a year holds a recap: ready from 10 sends, belowThreshold under it."
  enum ProfileYearRecapStatus {
    ready
    belowThreshold
  }

  "The day with the most climbs first sent."
  type ProfileRecapBusiestDay {
    "YYYY-MM-DD."
    date: String!
    sends: Int!
  }

  "One month of a year recap."
  type ProfileYearRecapMonth {
    "YYYY-MM."
    month: String!
    "Climbs first sent that month, so the twelve months add up to the year's sends."
    sends: Int!
    "Local days with any tick that month, attempts included."
    climbingDays: Int!
  }

  "Sends on one board type in a year recap. Board types never share a climb, so these add up to the year's sends."
  type ProfileYearRecapBoard {
    boardType: String!
    sends: Int!
  }

  """
  One board's sends in a year recap. layoutId is null when the board type alone is
  the unit: a spray wall, or a climb whose layout is unknown.
  """
  type ProfileYearRecapBoardShare {
    boardType: String!
    layoutId: Int
    sends: Int!
  }

  """
  The board and layout with the most sends in a year recap, built by
  buildYearTopBoard. Ties go to more climbing days, then the most recent send.
  Its sends and the others' add up to the year's sends.
  """
  type ProfileYearRecapTopBoard {
    boardType: String!
    "Null when the board type alone is the unit: a spray wall, or a layout that is not known."
    layoutId: Int
    "Distinct climbs sent on it."
    sends: Int!
    "Local days with any tick on it, attempts included."
    climbingDays: Int!
    "The angle with the most of its sends. Null for a spray wall, whose angle is set when it is built."
    angle: Int
    "Every send on it was at angle."
    everySendAtAngle: Boolean!
    "Every other board with a send in the year, most climbed first."
    others: [ProfileYearRecapBoardShare!]!
  }

  "One local calendar year on the chosen board, built by buildYearRecap."
  type ProfileYearRecap {
    year: Int!
    totals: ProfileSummaryTotals!
    "Exactly twelve, January first, empty months as zeros."
    months: [ProfileYearRecapMonth!]!
    "The year's local dates with any tick, ascending (YYYY-MM-DD)."
    climbedDates: [String!]!
    busiestDay: ProfileRecapBusiestDay
    "Sends per board type, most first."
    boards: [ProfileYearRecapBoard!]!
    "The most climbed board and layout of the year, with every other one. Null when nothing was sent."
    topBoard: ProfileYearRecapTopBoard
    "Up to three different climbs, hardest first."
    topSends: [ProfileTopSend!]!
    grades: [ProfileGradePyramidRow!]!
  }

  "What the requested year holds: its recap, or under 10 sends only how many it has."
  type ProfileYearRecapResult {
    year: Int!
    status: ProfileYearRecapStatus!
    "Distinct climbs sent in the year on the chosen board."
    sends: Int!
    "Present only when status is ready."
    recap: ProfileYearRecap
  }

  "Everything the Profile tab draws for one scope."
  type ProfileSummary {
    "Available when input.charts is supplied. Chart dates follow its timeframe independently of the recap period."
    charts: ProfileCharts
    scope: ProfileSummaryScope!
    hero: ProfileHeroSentence!
    totals: ProfileSummaryTotals!
    "Every board and layout in the resolved period, whichever is chosen."
    boards: [ProfileBoardCount!]!
    angles: [ProfileAngleCount!]!
    "Hardest grade first, one row per grade and board, only grades with a send."
    gradePyramid: [ProfileGradePyramidRow!]!
    "At most 12, hardest first."
    topSends: [ProfileTopSend!]!
    monthSeries: [ProfileMonthEntry!]!
    """
    Exactly 12 local ISO weeks on the chosen board, oldest first, empty weeks
    included. They end with the current week, or with the last week of a past
    month or year in scope. Not filtered by period.
    """
    weekSeries: [ProfileWeekEntry!]!
    consistency: ProfileConsistency!
    "The month the calendar and the recap describe (YYYY-MM)."
    focusMonth: String
    recap: ProfileRecap
    """
    The requested year's recap, whenever period is year (a year that fell back
    to all time reads as one with no sends). Null for a month or all time.
    """
    yearRecap: ProfileYearRecapResult
  }

  extend type Query {
    """
    A climber's Profile summary for one scope, computed from the ticks the
    viewer may see (the userTicks rules). Readable without signing in.
    """
    profileSummary(userId: ID!, input: ProfileSummaryInput!): ProfileSummary!
  }

  """
  The month or year a recap share image shows: the signed-in climber's own,
  read like ProfileSummaryInput. Exactly one of month and year.
  """
  input ProfileRecapShareLinkInput {
    "YYYY-MM, from 2000-01 to the current month in timeZone."
    month: String
    "A calendar year, from 2000 to the current year in timeZone."
    year: Int
    "IANA zone the month is read in. Defaults to UTC when absent or unrecognised."
    timeZone: String
    "One board type. Missing means every board."
    boardType: String
  }

  """
  A link to the recap share image (GET /og/profile-recap) that opens even when
  the profile is private. Signed over the climber, month or year, zone and board, and
  good for 24 hours; anyone holding it sees the image, nothing else.
  """
  type ProfileRecapShareLink {
    "The image URL. Treat it as a share target, not something to store."
    url: String!
    "ISO 8601. Ask for another one after this."
    expiresAt: String!
  }

  extend type Mutation {
    "Mint a 24-hour link to the signed-in climber's own recap share image."
    createProfileRecapShareLink(input: ProfileRecapShareLinkInput!): ProfileRecapShareLink!
  }
`;

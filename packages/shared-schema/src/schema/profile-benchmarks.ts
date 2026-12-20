// Benchmark completion on the Profile (epic #8682): how many of a board's
// benchmarks (Verified climbs on Kilter) a climber has sent, per grade, on one
// board, layout and angle. Every type mirrors a builder output in
// `@boardsesh/profile-stats` (`summary/benchmarks.ts`). Rules and costs:
// docs/data/benchmark-completion.md.
export const profileBenchmarksTypeDefs = /* GraphQL */ `
  "One board, layout and angle: the unit a benchmark list is counted per."
  input ProfileBenchmarkSetupInput {
    boardType: String!
    layoutId: Int!
    angle: Int!
  }

  input ProfileBenchmarksInput {
    "The Profile scope's board. Lists only its setups and picks the default among them. Missing means every board."
    boardType: String
    "One layout of boardType. Ignored without boardType."
    layoutId: Int
    """
    One setup by name. Missing means the setup with the most benchmark sends in
    scope. It picks what setup, grades, overall and closest describe; period still
    covers every setup in scope.
    """
    setup: ProfileBenchmarkSetupInput
    "YYYY-MM: the recap's month, for period. Wins over year."
    month: String
    "The recap's year, for period, when month is missing."
    year: Int
    "IANA zone a send's local date is read in, as ProfileSummaryInput.timeZone. Defaults to UTC."
    timeZone: String
  }

  "A setup with its counts. done and total are cumulative: every send ever, whatever the Profile's period."
  type ProfileBenchmarkSetup {
    boardType: String!
    layoutId: Int!
    angle: Int!
    "The board's own word for its list: 'verified' on Kilter, 'benchmark' elsewhere. A label, never a maker's endorsement."
    benchmarkTerm: String!
    "The size counted for: the wall the climber logged most of these benchmark sends on. Null when no wall is known, and then every size counts."
    sizeId: Int
    "The hold sets counted for, from the same wall. Null when no wall is known."
    setIds: [Int!]
    "Benchmarks of this setup sent (flash or send) at its angle."
    done: Int!
    "Benchmarks on the list that fit the wall, plus any of them sent elsewhere."
    total: Int!
    "Benchmarks of this setup first sent in the requested month or year. 0 without one."
    firstSendsInPeriod: Int!
    """
    Difficulty ids of this setup's grades whose last benchmark was first sent in
    the requested month or year, easiest first. Empty without one. Label them on
    this setup's board.
    """
    completedGradesInPeriod: [Int!]!
  }

  """
  One grade of a setup's list. difficulty is the list's own grade, never the
  crowd's; label it on the setup's board, which may read ids its own way.
  """
  type ProfileBenchmarkGrade {
    difficulty: Int!
    done: Int!
    total: Int!
    "Local date (YYYY-MM-DD) the last benchmark of the grade was first sent, when every one is. Null while one is to do."
    completedOn: String
  }

  type ProfileBenchmarkTotals {
    done: Int!
    total: Int!
  }

  "A benchmark first sent in the period, with what a board thumbnail needs to draw it."
  type ProfileBenchmarkClimb {
    boardType: String!
    layoutId: Int!
    climbUuid: String!
    climbName: String
    angle: Int!
    "The list's grade."
    difficulty: Int!
    "How the first send went: flash or send."
    status: TickStatus!
    "ISO 8601 instant of the first send."
    climbedAt: String!
    "Local date of the first send, YYYY-MM-DD."
    date: String!
    frames: String
    "The board to draw it on: the wall it was logged on, else the climber's own board it fits."
    renderBoard: RenderBoardConfig
  }

  """
  What happened in the requested month or year on every setup in scope (every
  board when boardType is missing), whichever setup is answered: the recap's
  numbers.
  """
  type ProfileBenchmarkPeriod {
    month: String
    year: Int
    """
    Benchmarks first sent in the period on every setup in scope: the sum of
    setups[].firstSendsInPeriod. A climb that is a benchmark at two angles is two
    list entries and counts once per angle.
    """
    firstSends: Int!
    "Up to three of them from any setup in scope, hardest first, then the latest first send. Each names its board, layout and angle."
    examples: [ProfileBenchmarkClimb!]!
    """
    The answered setup's completedGradesInPeriod: difficulty ids of its grades
    whose last benchmark was first sent in the period, easiest first. Empty when no
    setup is answered. Ids from two lists are two different grades, so every
    other setup's are on setups[].completedGradesInPeriod.
    """
    completedGrades: [Int!]!
  }

  type ProfileBenchmarks {
    "The setup the grades describe. Null when the scope has no benchmark send, or the setup asked for has no list."
    setup: ProfileBenchmarkSetup
    "Every setup in scope with a benchmark send, most sends first: the setup picker's rows."
    setups: [ProfileBenchmarkSetup!]!
    "The setup's grades, easiest first, only grades with a benchmark."
    grades: [ProfileBenchmarkGrade!]!
    overall: ProfileBenchmarkTotals!
    """
    The started, unfinished grade with the highest share done (ties: fewer left,
    then the easier grade), on the difficulty-id scale. A client that merges ids
    reading alike (4a, 4b and 4c are all V0) recomputes it from the merged rows
    with closestBenchmarkGrade.
    """
    closest: ProfileBenchmarkGrade
    "Null without month or year. With one it is never null, even when nothing is in scope."
    period: ProfileBenchmarkPeriod
    "The zone the dates were read in: the requested one, or UTC."
    timeZone: String!
  }

  extend type Query {
    """
    A climber's benchmark completion, from the ticks the viewer may see (the
    userTicks rules). Readable without signing in.
    """
    profileBenchmarks(userId: ID!, input: ProfileBenchmarksInput!): ProfileBenchmarks!
  }
`;

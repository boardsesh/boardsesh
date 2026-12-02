export const newBenchmarksTypeDefs = /* GraphQL */ `
  """
  One of the climber's boards a new-benchmarks shelf covers. Enough to label
  the shelf and to open a climb on the board.
  """
  type NewBenchmarkShelfBoard {
    uuid: ID!
    name: String!
    slug: String!
    boardType: String!
    layoutId: Int!
    sizeId: Int!
    setIds: [Int!]!
    "The angle the board is set to."
    angle: Int!
    "False for a fixed-angle board, which only gets benchmarks at its own angle."
    isAngleAdjustable: Boolean!
  }

  "A new benchmark on a shelf, ranked for the climber who asked."
  type NewBenchmarkClimb {
    "Hydrated at the angle it was marked at."
    climb: Climb!
    angle: Int!
    "When the climb became a benchmark at this angle (ISO 8601)."
    markedAt: String!
    "Inside the climber's grade band (top V -3 to +1). False with no graded sends."
    inGradeRange: Boolean!
  }

  """
  New benchmarks (marked in the last 30 days, not sent by the climber) that fit
  one or more of the climber's boards. Boards with the same type, layout, size,
  hold sets and angle mode share one shelf. See docs/data/new-benchmarks.md.
  """
  type NewBenchmarkShelf {
    "Stable id of the fit, the key the app stores its seen mark under."
    fitKey: String!
    "The climber's boards this shelf covers, the most recently used first. Never empty."
    boards: [NewBenchmarkShelfBoard!]!
    "The board's own word for its list: 'verified' on Kilter, 'benchmark' elsewhere."
    benchmarkTerm: String!
    "The public generated playlist for the first board's layout at its angle, when one is published."
    playlistUuid: ID
    "Every new benchmark on the shelf, before the per-board cap."
    totalNew: Int!
    "How many of those are inside the climber's grade band."
    inGradeCount: Int!
    "The newest mark on the shelf (ISO 8601)."
    newestMarkedAt: String!
    "The first perBoard climbs, the climber's grade range first."
    climbs: [NewBenchmarkClimb!]!
  }

  extend type Query {
    """
    New benchmarks on the boards the climber owns or follows (spray walls
    excluded), one shelf per fit. With boardUuid, only that board. Empty for
    anonymous callers and when nothing new fits. perBoard is clamped to 1..50.
    """
    newBenchmarksForMe(boardUuid: ID, perBoard: Int = 12): [NewBenchmarkShelf!]!
  }
`;

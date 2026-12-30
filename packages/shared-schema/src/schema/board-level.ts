export const boardLevelTypeDefs = /* GraphQL */ `
  # ============================================
  # Board Level Types
  # ============================================

  """
  Where a board level comes from, best first.
  """
  enum BoardLevelSource {
    "The middle half of each recent climbing day's hardest send"
    USUAL_RANGE
    "Two grades below their best send on the board to one above"
    BEST_SEND
    "The climber picked it: they have no send there with a trusted grade"
    PICKED
  }

  """
  A climber's level on one board. A board is its type and layout: every size, hold
  set and angle shares it. Grades are difficulty ids, and the range is whole V grades.
  """
  type BoardLevel {
    boardType: String!
    layoutId: Int!
    minGrade: Int!
    maxGrade: Int!
    source: BoardLevelSource!
    "The hardest send with a trusted grade on this board. Null when the level was picked."
    bestGrade: Int
  }

  """
  Input for pickBoardLevel.
  """
  input PickBoardLevelInput {
    "Board type. A spray wall has no crowd grades, so it is refused."
    boardType: String!
    "Layout, from the board catalogue"
    layoutId: Int!
    "Lowest difficulty id, as in ClimbSearchInput.minGrade"
    minGrade: Int!
    "Highest difficulty id, as in ClimbSearchInput.maxGrade"
    maxGrade: Int!
  }

  extend type Query {
    """
    The caller's own level on a board, or null when they have no send there with a
    trusted grade and picked none. Never taken from another board.
    Requires authentication.
    """
    myBoardLevel(boardType: String!, layoutId: Int!): BoardLevel
  }

  extend type Mutation {
    """
    Keep the grades the caller picked for a board. Returns the level in use, which
    is still the one from their sends when they have any with a trusted grade there.
    Requires authentication.
    """
    pickBoardLevel(input: PickBoardLevelInput!): BoardLevel!
  }
`;

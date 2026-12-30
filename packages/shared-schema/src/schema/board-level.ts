export const boardLevelTypeDefs = /* GraphQL */ `
  # ============================================
  # Board Level Types
  # ============================================

  """
  Where a board level comes from. A picked one always goes first, then the usual range, then the best send.
  """
  enum BoardLevelSource {
    "The middle half of each recent climbing day's hardest send"
    USUAL_RANGE
    "Two grades below their best send on the board to one above"
    BEST_SEND
    "The climber picked it. It stays until they pick again or clear it"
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
    Keep the grades the caller picked for a board. They are their level there from
    now on, whatever they send, until they pick again or call clearBoardLevel.
    Returns that level, widened to whole V grades.
    Requires authentication.
    """
    pickBoardLevel(input: PickBoardLevelInput!): BoardLevel!

    """
    Forget the grades the caller picked for a board and go by their sends again.
    Returns the level now in use, or null when they have no send there with a
    trusted grade. Does nothing when they picked none.
    Requires authentication.
    """
    clearBoardLevel(boardType: String!, layoutId: Int!): BoardLevel
  }
`;

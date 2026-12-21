export const boardSetupSourceTypeDefs = /* GraphQL */ `
  """
  Where a board's setup (layout, size, sets, angle) came from, so a screen can
  say how far to trust it. Decided from sync provenance with joins only. See
  docs/data/gym-map-snapshot.md.
  """
  enum BoardSetupSource {
    "A Kilter wall import names this board: layout, size and sets are confirmed."
    KILTER_IMPORT
    "The Aurora wall crawl read this board: layout, size, sets and angle are confirmed."
    AURORA_CRAWL
    "A person set this board up on Boardsesh: layout and size are theirs, the angle is not confirmed."
    OWNER
    "Public board data put a default setup here and nobody has read the real one yet."
    DEFAULT
    "The MoonBoard location sync put it here: the layout and angle are unknown."
    MOONBOARD_SYNC
  }

  extend type UserBoard {
    "Where this board's setup came from. Null when the board can no longer be read."
    setupSource: BoardSetupSource
  }
`;

export const climbLaterTypeDefs = /* GraphQL */ `
  # ============================================
  # Climb Later Types
  # ============================================

  """
  Input for saving a climb to climb later (idempotent, sync-safe). One save per
  climb: angle and mirror say how it was seen, and are not part of its identity.
  """
  input AddClimbLaterInput {
    "Board type of the climb"
    boardType: String!
    "Climb UUID to save"
    climbUuid: String!
    "The wall angle the climb was seen at, when known"
    angle: Int
    "Whether the climb was seen mirrored. Defaults to false."
    isMirror: Boolean
    """
    When the climber saved it, ISO-8601. Sent by a queued offline save, so a send
    logged since then still takes the climb off. A time in the future counts as
    now, and one before 2016 is refused. Omitted means now.
    """
    savedAt: String
  }

  """
  Input for taking a climb off the Climb later list (idempotent, sync-safe).
  """
  input RemoveClimbLaterInput {
    "Board type of the climb"
    boardType: String!
    "Climb UUID to remove. Every duplicate of the climb goes with it."
    climbUuid: String!
    """
    The savedAt of the save being removed, ISO-8601: what was read from the list,
    not the time of the tap. A save made later, on another phone, then stays.
    Omitted removes the climb whenever it was saved.
    """
    savedAt: String
  }

  """
  A climb on the caller's Climb later list.
  """
  type ClimbLaterEntry {
    "Board type of the climb"
    boardType: String!
    "Climb UUID. The canonical climb's, when the saved one is a duplicate of it."
    climbUuid: String!
    "The wall angle it was saved at, when known"
    angle: Int
    "Whether it was saved mirrored"
    isMirror: Boolean!
    "When it was last saved, ISO-8601"
    savedAt: String!
  }

  extend type Query {
    """
    The climbs on the caller's own Climb later list, newest save first. Every
    save is returned: a climber can hold at most 5,000. A climb they flashed or
    sent after saving it, at any angle, is left out, and so is one they can no
    longer read. Requires authentication.
    """
    myClimbLater: [ClimbLaterEntry!]!

    """
    Offline sync pull: the authenticated user's Climb later saves changed since
    the cursor, those of climbs sent since included. Same shape as syncFavorites.
    """
    syncClimbLater(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
  }

  extend type Mutation {
    """
    Save a climb to climb later. Idempotent, so the offline mutation queue can
    safely retry: a climb already saved takes the angle, mirror and savedAt of
    the latest save, and an older save arriving late changes nothing. A climber
    with 5,000 saves is refused a new climb with CLIMB_LATER_FULL, and can still
    save one of those again. Always returns true. At most 120 a minute.
    """
    addClimbLater(input: AddClimbLaterInput!): Boolean!

    """
    Take a climb off the Climb later list. Idempotent: a climb that is not on it
    is a no-op. Always returns true. At most 120 a minute.
    """
    removeClimbLater(input: RemoveClimbLaterInput!): Boolean!

    """
    Take every climb saved at or before savedBefore (ISO-8601) off the Climb
    later list, on every board. A climb saved after the climber looked at the
    list stays. Returns how many saves were removed, including those of climbs
    sent since. At most 10 a minute.
    """
    clearClimbLater(savedBefore: String!): Int!
  }
`;

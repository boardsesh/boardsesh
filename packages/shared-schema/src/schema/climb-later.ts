export const climbLaterTypeDefs = /* GraphQL */ `
  # ============================================
  # Climb Later Types
  # ============================================

  # The list is the climber's favourites: addFavorite and removeFavorite write it.

  """
  Input for addClimbLater, which writes a favourite.
  """
  input AddClimbLaterInput {
    "Board type of the climb"
    boardType: String!
    "Climb UUID to save"
    climbUuid: String!
    "The wall angle the climb was seen at, when known"
    angle: Int
    "Ignored: a favourite holds no mirror."
    isMirror: Boolean
    "Ignored: a favourite holds the time it reached the server. Refused before 2016."
    savedAt: String
  }

  """
  Input for removeClimbLater, which removes a favourite.
  """
  input RemoveClimbLaterInput {
    "Board type of the climb"
    boardType: String!
    "Climb UUID to remove. Every duplicate of the climb goes with it."
    climbUuid: String!
    "Ignored. Refused before 2016."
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
    "Always false: a favourite holds no mirror."
    isMirror: Boolean!
    "When it was saved, ISO-8601"
    savedAt: String!
    "Whether the caller has a flash or send of the climb in their logbook, at any angle, at any time"
    isSent: Boolean!
    """
    The climbs that were saved to put this one on the list: itself, a duplicate of
    it, or several. Each of them reads as saved.
    """
    savedUuids: [String!]!
  }

  """
  What clearing the caller's Climb later list would take off, for the confirm.
  """
  type ClimbLaterClearPreview {
    "Climbs on the list"
    climbCount: Int!
    "How many of them are sent"
    sentCount: Int!
    """
    The save time of the newest climb counted, for clearClimbLaterList: a climb
    saved after this answer is never cleared. Null when the list is empty.
    """
    savedBefore: String
  }

  """
  Which climbs clearClimbLaterList takes off.
  """
  enum ClimbLaterClearScope {
    ALL
    SENT
  }

  """
  Input for clearing the caller's Climb later list.
  """
  input ClearClimbLaterListInput {
    "Every climb, or only the sent ones. The server decides which are sent."
    scope: ClimbLaterClearScope!
    "ClimbLaterClearPreview.savedBefore, exactly as it was sent"
    savedBefore: String!
    """
    How many climbs the climber was told would go: climbCount, or sentCount for
    SENT. When it would be more by now, nothing is taken off and confirmAgain is
    true. Leave it out to take off whatever is due.
    """
    confirmedCount: Int
  }

  """
  A climb clearClimbLaterList took off, by its canonical climb.
  """
  type ClearedClimbLaterClimb {
    "Board type of the climb"
    boardType: String!
    "Climb UUID"
    climbUuid: String!
    """
    The climbs that were saved to put it on the list: itself, a duplicate of it, or
    several. A phone that saved a duplicate may not know which climb it stands for.
    """
    savedUuids: [String!]!
  }

  """
  What clearClimbLaterList took off.
  """
  type ClearClimbLaterListResult {
    "The climbs taken off"
    removed: [ClearedClimbLaterClimb!]!
    """
    More climbs would go than confirmedCount, so none did. Count again and ask the
    climber again.
    """
    confirmAgain: Boolean!
  }

  extend type Query {
    """
    The climbs on the caller's own Climb later list, which is every climb they
    favourited, newest first. A climb they sent stays on it, with isSent. One they
    can no longer read is left out. Not paged. Requires authentication.
    """
    myClimbLater: [ClimbLaterEntry!]!

    """
    How many climbs clearing the caller's Climb later list would take off, now.
    Requires authentication. At most 60 a minute.
    """
    climbLaterClearPreview: ClimbLaterClearPreview!

    """
    Offline sync pull of the store from before Climb later held the caller's
    favourites. Nothing writes it any more. Same shape as syncFavorites.
    """
    syncClimbLater(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
      @deprecated(reason: "Pull syncFavorites, which holds every climb this did.")
  }

  extend type Mutation {
    """
    addFavorite, under the name earlier builds and writes still waiting on a phone
    know it by. Always returns true. At most 120 a minute.
    """
    addClimbLater(input: AddClimbLaterInput!): Boolean! @deprecated(reason: "Use addFavorite.")

    """
    removeFavorite, for the same writes. Always returns true. At most 120 a minute.
    """
    removeClimbLater(input: RemoveClimbLaterInput!): Boolean! @deprecated(reason: "Use removeFavorite.")

    """
    Always refused, with CLIENT_UPDATE_REQUIRED. The builds that send it asked the
    climber about far fewer climbs than the list now holds.
    """
    clearClimbLater(savedBefore: String!): Int! @deprecated(reason: "Use clearClimbLaterList.")

    """
    Take every climb, or only the sent ones, off the caller's Climb later list, on
    every board. This deletes their favourites. A climb saved after savedBefore
    stays, and so does one the list does not show. At most 10 a minute.
    """
    clearClimbLaterList(input: ClearClimbLaterListInput!): ClearClimbLaterListResult!
  }
`;

export const logbookImportTypeDefs = /* GraphQL */ `
  "Why a climber is offered a logbook import. The first rule that matches wins, in this order."
  enum LogbookImportAudience {
    "First Boardsesh tick at least 60 days ago, on at least 5 different days."
    STARTED_FROM_ZERO
    "The account is at most 7 days old."
    NEW_ACCOUNT
    "At most 11 ticks in total, 0 included."
    FEW_TICKS
  }

  "What the climber did with the import offer."
  enum LogbookImportOfferEvent {
    "The offer was on screen. The first one is kept; later ones change nothing."
    SHOWN
    "The climber took the offer."
    STARTED
    "The climber said not now."
    DECLINED
  }

  "Where one board brand's import stands."
  enum LogbookImportState {
    "A link was made once, but there is nothing to copy with and nothing was copied."
    NOT_LINKED
    "Linked and waiting for the copy to start."
    QUEUED
    "The copy is running."
    COPYING
    "The copy finished at least once. Ticks may still be 0 for an empty logbook."
    DONE
    "The copy stopped and the climber can try again."
    FAILED
    "The board no longer accepts the saved login. Linking again fixes it."
    NEEDS_RELINK
  }

  "The logbook import offer for the signed-in climber."
  type LogbookImportOffer {
    audience: LogbookImportAudience!
    """
    The board brand to offer: the one with the most ticks, else the board type
    the app passed as activeBoardType. Always one Boardsesh can import from
    (kilter, tension, decoy, touchstone, grasshopper, soill or moonboard).
    """
    boardType: String!
    "Every tick the climber has logged, attempts included. All native: the offer never exists once anything was imported."
    tickCount: Int!
    "Flashes and sends among those ticks."
    sendCount: Int!
    "ISO 8601. When the first of those ticks was climbed. Null with no ticks."
    firstClimbedAt: String
  }

  "One board brand's import for the signed-in climber."
  type LogbookImportStatus {
    "kilter, tension, decoy, touchstone, grasshopper, soill or moonboard."
    boardType: String!
    state: LogbookImportState!
    "Ticks on this brand that came from outside Boardsesh (account sync or file import), attempts included."
    ticksAdded: Int!
    "ISO 8601. When the link or the import request was made. Null when unknown."
    startedAt: String
    """
    ISO 8601. When this brand's logbook first arrived: the MoonBoard import's
    completion, else when the first imported tick landed. Set only for DONE and
    NEEDS_RELINK. Routine syncs after the first copy do not move it.
    """
    finishedAt: String
    "ISO 8601. When the climber closed this brand's arrival replay. Null until then."
    arrivalSeenAt: String
  }

  "A climb from an imported logbook, with what is needed to draw it on the board."
  type ArrivalClimb {
    climbUuid: String!
    name: String!
    "The angle it was climbed at."
    angle: Int!
    isMirror: Boolean!
    "Difficulty id on the brand's scale: the climber's own grade, else the consensus. Null when neither exists."
    difficulty: Int
    "Encoded holds. Null when the climb is not in the catalogue."
    frames: String
    layoutId: Int
    "Board configuration to draw the climb on. Null when it cannot be resolved."
    renderBoard: RenderBoardConfig
    "ISO 8601. The send shown: the first send of the hardest climb, the latest send of the go-to climb."
    climbedAt: String!
  }

  "Ticks at one difficulty."
  type LogbookArrivalGradeCount {
    "Difficulty id on the brand's scale. The app maps it to a grade name."
    difficulty: Int!
    "Sends (flashes and sends) at this difficulty."
    count: Int!
  }

  """
  The imported part of one brand's logbook, for the arrival replay. Every number
  counts imported ticks only (not ticks logged in Boardsesh).
  """
  type LogbookArrival {
    boardType: String!
    "Imported ticks, attempts included."
    tickCount: Int!
    "Imported flashes and sends."
    sendCount: Int!
    flashCount: Int!
    "ISO 8601. The oldest imported tick."
    firstClimbedAt: String
    "The hardest graded send. Ties go to the earliest. Null without a graded send."
    hardestSend: ArrivalClimb
    "The climb sent most often, only when sent at least 3 times."
    goToClimb: ArrivalClimb
    "Sends of goToClimb. Null when goToClimb is null."
    goToSendCount: Int
    "Sends per difficulty, easiest first. Ungraded sends are left out."
    gradeCounts: [LogbookArrivalGradeCount!]!
    "ISO 8601. When the climber closed the replay. Null until then."
    seenAt: String
  }

  extend type Query {
    """
    The logbook import offer, or null when there is none to show: signed out,
    anything already imported, any board account linked or MoonBoard import
    requested, the offer already shown once, no rule matching, or a main board
    Boardsesh cannot import from. activeBoardType is the app's current board
    type, used only when the climber has no ticks.
    """
    logbookImportOffer(activeBoardType: String): LogbookImportOffer
    """
    The same once-only offer for a new account that has not picked a board yet,
    asked before its first pick. No board means no brand, so it returns only the
    audience, and the app asks which app the climber logged on. Null on the same
    guards and rules as logbookImportOffer, or when the climber's main board is
    one Boardsesh cannot import from.
    """
    logbookImportOfferBeforeFirstBoard: LogbookImportAudience
    "One row per brand the climber linked, asked to import or imported into. Empty when signed out or none."
    logbookImports: [LogbookImportStatus!]!
    "The imported part of one brand's logbook. Null when signed out or nothing was imported for it."
    logbookArrival(boardType: String!): LogbookArrival
  }

  extend type Mutation {
    "Record what the climber did with the import offer. Requires sign-in. Returns true."
    recordLogbookImportOffer(event: LogbookImportOfferEvent!): Boolean!
    "Record that the climber closed the arrival replay for one brand. Requires sign-in. Returns true."
    markLogbookArrivalSeen(boardType: String!): Boolean!
  }
`;

/**
 * Running a gym comp (epic #8916, docs/product/gym-comps.md): the host's
 * control moves, the judges' score events and the live snapshot every screen
 * renders. Everything here answers null, or is refused, while the `gym-comps`
 * server flag is off.
 *
 * The snapshot (`CompLiveSnapshot`) is frozen once a client reads it: slices 4,
 * 6 and 7 render it. Field names follow slice 2: an object's own id is `uuid`,
 * a reference is `<thing>Uuid`. The folded state keeps the field names of
 * `@boardsesh/comp-scoring` with every database id replaced by a uuid.
 */
export const compLiveTypeDefs = /* GraphQL */ `
  "Where the comp on a board stands, read from its categories."
  enum CompLivePhase {
    "No category has started yet."
    upcoming
    "A category is live."
    live
    "A category is paused. The board is free until it resumes."
    break
    "A category has finished and the next has not started."
    between_categories
    "Every category has finished or been published."
    finished
  }

  "Where an entrant stands in the fold."
  enum CompLiveEntrantStatus {
    "Their division's start rung has not been reached."
    waiting
    "On the live rung, not yet topped, lives left."
    in
    "Topped the live rung, or between rungs the last one climbed."
    through
    out
    no_show
  }

  enum CompOutReason {
    "Lost their last life."
    lives
    withdrawn
    "The host moved past a rung they had not topped."
    rung_closed
  }

  "What the host's console suggests next. Only while the category is live."
  enum CompHostPrompt {
    next_rung
    end_category
  }

  enum CompCallKind {
    "A top."
    sent
    "A fall with lives left."
    life_lost
    "A fall that cost the last life."
    out
    "A top on the last rung of the ladder."
    through_all
    "A top that leaves everyone else in the division out."
    winner
  }

  "The rung being climbed. Its climb is in the category's revealedRungs."
  type CompLiveRung {
    rungUuid: ID!
    position: Int!
    "Entrants still climbing it."
    inCount: Int!
    "Entrants who topped it."
    throughCount: Int!
    "Nobody is left climbing it."
    complete: Boolean!
    "A later rung that is not skipped exists."
    hasNextRung: Boolean!
  }

  type CompLiveEntrant {
    entrantUuid: ID!
    status: CompLiveEntrantStatus!
    livesLeft: Int!
    "Where they went out. Null while they are not out, or when that rung is not shown to everyone."
    outRungUuid: ID
    outReason: CompOutReason
    "Goes so far on the live rung."
    goesOnLiveRung: Int!
    highestToppedPosition: Int
  }

  type CompLiveStandingRow {
    entrantUuid: ID!
    "Competition ranking: 1, 2, =3, =3, 5. Null for a no-show."
    place: Int
    "Another entrant has the same place."
    sharedPlace: Boolean!
    status: CompLiveEntrantStatus!
    highestToppedPosition: Int
    "Goes on the rungs they topped: the tie-break."
    goesOnToppedRungs: Int!
  }

  type CompLiveDivisionStandings {
    divisionUuid: ID!
    "Best first, equal places by running order, no-shows last."
    rows: [CompLiveStandingRow!]!
  }

  "One category's folded state."
  type CompLiveCategory {
    categoryUuid: ID!
    status: CompCategoryStatus!
    "The expectedRevision the next control move on this category must send."
    revision: Int!
    "The newest score event's seq. Null before the first. A judge's unsent events take seqs above it."
    lastSeq: Int
    liveRung: CompLiveRung
    "The entrant on the mat."
    upNow: ID
    "The next two in rotation, if nobody tops or drops out."
    upNext: [ID!]!
    "By running order."
    entrants: [CompLiveEntrant!]!
    "One entry per division, in division order."
    standings: [CompLiveDivisionStandings!]!
    hostPrompt: CompHostPrompt
    "The newest event an Undo button would void: a top, fall or withdraw that counts, or a swap or skip that stands."
    lastUndoableEventId: ID
    "ISO 8601. The actual start once started, else the estimate."
    estimatedStartAt: String
  }

  "The most recent counted go, so every screen shows the same call. Show it for 6 seconds from at, against serverTime."
  type CompLastCall {
    kind: CompCallKind!
    entrantUuid: ID!
    rungUuid: ID!
    "ISO 8601, the server's clock when the go was recorded."
    at: String!
  }

  """
  Everything a screen needs to show a comp, sent whole on every change. The
  public stream (boardComp) carries the public Comp: rungs only once lit, names
  only with consent. The staff stream (compLive) carries every name.
  """
  type CompLiveSnapshot {
    comp: Comp!
    phase: CompLivePhase!
    "The category that is live or paused, if any."
    liveCategoryUuid: ID
    "The comp's revision. It moves on with every control move, so (revision, lastSeq) orders snapshots."
    revision: Int!
    "lastSeq of the live or paused category, else of the category that started last."
    lastSeq: Int
    "ISO 8601. The server's clock when this snapshot was sent."
    serverTime: String!
    "By category position."
    categories: [CompLiveCategory!]!
    lastCall: CompLastCall
  }

  "The comp a board is getting: one live now, or the next one within 7 days."
  type BoardUpcomingComp {
    uuid: ID!
    gymUuid: ID!
    boardUuid: ID!
    name: String!
    "ISO 8601."
    startsAt: String
    "live or scheduled."
    status: CompStatus!
    registrationUrl: String
    categoryCount: Int!
  }

  "A control move on one category. expectedRevision is the category's revision the console last saw."
  input CompControlInput {
    categoryUuid: ID!
    expectedRevision: Int!
  }

  enum CompControlStatus {
    "The move was made."
    applied
    "expectedRevision was stale. Nothing changed; snapshot is the state that won."
    conflict
  }

  type CompControlResult {
    status: CompControlStatus!
    "The category's revision now: send it with the next move."
    revision: Int!
    "The staff snapshot after the move, every name included."
    snapshot: CompLiveSnapshot!
  }

  "What a judge's device may record. Swaps and skips are host control moves."
  enum CompScoreEventInputKind {
    top
    fall
    withdraw
    "Cancels targetEventId. Voiding a void restores the original."
    void
  }

  input CompScoreEventInput {
    "A uuid made on the device. It is the event's id: sending it again records nothing new."
    id: ID!
    kind: CompScoreEventInputKind!
    "top, fall and withdraw."
    entrantUuid: ID
    "top, fall and withdraw: a rung that is live or was climbed."
    rungUuid: ID
    "void only."
    targetEventId: ID
  }

  "Why an event was not recorded."
  enum CompScoreRejection {
    duplicate_id
    wrong_category
    unknown_kind
    missing_entrant
    unknown_entrant
    missing_rung
    unknown_rung
    missing_target
    unknown_target
    target_not_earlier
    rung_not_active
    rung_not_reached
    already_skipped
    no_spare
    entrant_no_show
    entrant_out
    below_start_rung
    not_through
    already_topped
    "The category is not live or paused (voids: not live, paused or finished)."
    category_closed
    "Only a host may undo a swap or skip."
    host_only
    "The ladder moved on since that swap or skip."
    ladder_moved_on
    "A swap or skip is undone once, by voiding it directly. Swap or skip again instead."
    ladder_redo
  }

  type CompScoreEventResult {
    id: ID!
    "Recorded, now or on an earlier send of the same id."
    accepted: Boolean!
    "Set when accepted."
    seq: Int
    "Set when not accepted."
    reason: CompScoreRejection
  }

  type RecordCompScoreEventsResult {
    "One per event sent, in the order sent."
    results: [CompScoreEventResult!]!
    "The staff snapshot after the batch."
    snapshot: CompLiveSnapshot!
  }

  extend type Query {
    "The comp on a board: live, starting within a day, or finished within 12 hours. Null when there is none the caller may read."
    boardComp(boardUuid: ID!): CompLiveSnapshot
    "The comp live on a board, or the next one within 7 days. Cached for 5 minutes per board."
    boardUpcomingComp(boardUuid: ID!): BoardUpcomingComp
  }

  extend type Mutation {
    "ready to live: lights rung 1. One category of a comp, and one comp per board, at a time. Hosts only."
    startCompCategory(input: CompControlInput!): CompControlResult!
    "The live rung is done and the next rung that is not skipped goes live. Hosts only."
    advanceCompRung(input: CompControlInput!): CompControlResult!
    "live to paused: the board is free during the break. Hosts only."
    pauseCompCategory(input: CompControlInput!): CompControlResult!
    "paused to live. Hosts only."
    resumeCompCategory(input: CompControlInput!): CompControlResult!
    "Replace the live rung with its next spare. Goes on the old rung stop counting. Hosts only."
    swapCompRung(input: CompControlInput!): CompControlResult!
    "Drop the live rung; goes on it stop counting and nothing is live until advanceCompRung. Hosts only."
    skipCompRung(input: CompControlInput!): CompControlResult!
    "live or paused to finished. Hosts only."
    endCompCategory(input: CompControlInput!): CompControlResult!
    "finished back to live, on the rung it ended on. Hosts only."
    reopenCompCategory(input: CompControlInput!): CompControlResult!
    "finished to published: the results are final. Hosts only."
    publishCompCategory(input: CompControlInput!): CompControlResult!
    """
    Record up to 50 events from a judge's device, in order. Each is checked
    against the fold; a refused one reports why and the rest still land. Hosts
    and judges.
    """
    recordCompScoreEvents(categoryUuid: ID!, events: [CompScoreEventInput!]!): RecordCompScoreEventsResult!
  }

  extend type Subscription {
    "boardComp, sent whole on every change. Null when the board has no comp the caller may read."
    boardComp(boardUuid: ID!): CompLiveSnapshot
    "The staff snapshot of one comp, every name included. Hosts and judges only; null for anyone else."
    compLive(compUuid: ID!): CompLiveSnapshot
  }
`;

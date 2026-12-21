/**
 * Gym competitions on one board (epic #8916, docs/product/gym-comps.md): the
 * setup API. Two shapes on purpose: `CompSetup` is what staff read (every rung,
 * every entrant field), `Comp` is what everyone else reads (only rungs that are
 * lit or climbed, names only with consent). Every read answers null or an empty
 * list and every write is refused while the `gym-comps` server flag is off.
 *
 * Enum values are lowercase and match the database values exactly.
 */
export const compsTypeDefs = /* GraphQL */ `
  "Where a comp stands. A draft is seen only by its staff."
  enum CompStatus {
    draft
    scheduled
    live
    finished
    cancelled
  }

  "Where a category stands. Setup changes only while draft; finished may return to live."
  enum CompCategoryStatus {
    draft
    ready
    live
    paused
    finished
    published
  }

  "How a category is climbed. One format today."
  enum CompCategoryFormat {
    "Climb the ladder rung by rung. A top is through, a fall costs a life, the last life lost is out."
    ladder_knockout
  }

  enum CompRungState {
    pending
    live
    done
    skipped
  }

  enum CompEntrantStatus {
    registered
    checked_in
    no_show
    "Set by scoring (a withdraw event), never by setStatus."
    withdrawn
  }

  "A role on one comp. Gym owners, admins and editors are hosts; judges score and read setup but change nothing."
  enum CompStaffRole {
    host
    judge
  }

  "A podium inside a category. Its entrants start at startRungPosition."
  type CompDivision {
    uuid: ID!
    name: String!
    "A rung position, from 1."
    startRungPosition: Int!
    "Order inside the category, from 1."
    position: Int!
  }

  "One rung as staff see it, whatever its state."
  type CompSetupRung {
    uuid: ID!
    "From 1. A spare has the position of the rung it stands in for."
    position: Int!
    climbUuid: String!
    mirrored: Boolean!
    "Copied at the category angle when the rung was made; the host may change it."
    gradeLabel: String
    state: CompRungState!
    "Set on a spare: the rung it stands in for."
    spareOfRungUuid: ID
    "The climb's name from the catalogue. Null when the climb is gone from it."
    climbName: String
    "Encoded holds from the catalogue. Null when the climb is gone from it."
    frames: String
  }

  "One entrant as staff see it."
  type CompSetupEntrant {
    uuid: ID!
    divisionUuid: ID!
    "At most 16 characters, as the host typed it."
    screenName: String!
    "Whether the host confirmed the climber agreed to show this name on gym screens."
    nameConsent: Boolean!
    "From 1, contiguous inside the category."
    runningOrder: Int!
    status: CompEntrantStatus!
    "The entry is linked to a climber's account (they joined or claimed it), so a claim code would be refused. Staff only; never on a public shape."
    hasAccount: Boolean!
  }

  type CompSetupCategory {
    uuid: ID!
    name: String!
    angle: Int!
    "1 to 5."
    lives: Int!
    format: CompCategoryFormat!
    status: CompCategoryStatus!
    "Order inside the comp, from 1."
    position: Int!
    "ISO 8601. When the host plans to start it. Nothing starts on its own."
    plannedStartAt: String
    revision: Int!
    divisions: [CompDivision!]!
    "Every rung, spares included, by position (each spare after the rung it stands in for)."
    rungs: [CompSetupRung!]!
    "By running order."
    entrants: [CompSetupEntrant!]!
  }

  "A judge invited to one comp."
  type CompJudge {
    userId: ID!
    displayName: String
    avatarUrl: String
    "ISO 8601."
    addedAt: String!
  }

  "A comp as its staff see it. Only hosts and judges of the comp can read it."
  type CompSetup {
    uuid: ID!
    gymUuid: ID!
    boardUuid: ID!
    boardName: String!
    boardType: String!
    name: String!
    description: String
    "The gym's own sign-up page."
    registrationUrl: String
    "ISO 8601. When the comp is planned to start."
    startsAt: String
    status: CompStatus!
    revision: Int!
    "The caller's role on this comp."
    viewerRole: CompStaffRole!
    "By position."
    categories: [CompSetupCategory!]!
    judges: [CompJudge!]!
    "ISO 8601."
    createdAt: String!
    "ISO 8601."
    updatedAt: String!
  }

  "A rung everyone may see: it is lit now or was climbed. Rungs still to come are never sent."
  type CompRevealedRung {
    uuid: ID!
    position: Int!
    climbUuid: String!
    mirrored: Boolean!
    gradeLabel: String
    state: CompRungState!
    climbName: String
    frames: String
  }

  "An entrant as everyone sees them."
  type CompEntrant {
    uuid: ID!
    divisionUuid: ID!
    "The host-typed name, only when the climber agreed to show it. Null otherwise: show a stand-in from the running order."
    screenName: String
    runningOrder: Int!
    status: CompEntrantStatus!
  }

  type CompCategory {
    uuid: ID!
    name: String!
    angle: Int!
    lives: Int!
    format: CompCategoryFormat!
    status: CompCategoryStatus!
    position: Int!
    plannedStartAt: String
    divisions: [CompDivision!]!
    "Only rungs that are live or done, by position."
    revealedRungs: [CompRevealedRung!]!
    "By running order."
    entrants: [CompEntrant!]!
  }

  "A comp as everyone sees it. Drafts are never shown."
  type Comp {
    uuid: ID!
    gymUuid: ID!
    boardUuid: ID!
    boardName: String!
    name: String!
    description: String
    registrationUrl: String
    startsAt: String
    status: CompStatus!
    categories: [CompCategory!]!
  }

  "One comp in a gym's list."
  type CompSummary {
    uuid: ID!
    boardUuid: ID!
    boardName: String!
    name: String!
    startsAt: String
    status: CompStatus!
    categoryCount: Int!
    "The caller's role on this comp, or null when they have none."
    viewerRole: CompStaffRole
  }

  "What a ladder import did."
  type CompLadderImport {
    comp: CompSetup!
    "Rungs added."
    imported: Int!
    "Playlist climbs left out: not on this board, not readable by the caller, or already on the ladder."
    skipped: Int!
  }

  input CreateCompInput {
    gymUuid: ID!
    "A board linked to the gym."
    boardUuid: ID!
    "1 to 80 characters."
    name: String!
    "Up to 2000 characters."
    description: String
    "An https link to the gym's own sign-up page."
    registrationUrl: String
    "ISO 8601."
    startsAt: String
  }

  "Omitted fields stay as they are; null clears an optional field."
  input UpdateCompInput {
    compUuid: ID!
    name: String
    description: String
    registrationUrl: String
    startsAt: String
  }

  input AddCompCategoryInput {
    compUuid: ID!
    "1 to 60 characters."
    name: String!
    "An angle the comp's board supports."
    angle: Int!
    "1 to 5, default 3."
    lives: Int
    "ISO 8601."
    plannedStartAt: String
  }

  "Draft categories only. Changing the angle reads every rung's grade label again."
  input UpdateCompCategoryInput {
    categoryUuid: ID!
    name: String
    angle: Int
    lives: Int
    plannedStartAt: String
  }

  input AddCompDivisionInput {
    categoryUuid: ID!
    "1 to 40 characters."
    name: String!
    "Default 1."
    startRungPosition: Int
  }

  input UpdateCompDivisionInput {
    divisionUuid: ID!
    name: String
    startRungPosition: Int
  }

  input ImportCompLadderInput {
    categoryUuid: ID!
    "A playlist the caller can read. Its climbs are copied; later playlist edits do not change the comp."
    playlistUuid: ID!
    "Remove the ladder's rungs (and spares) first. Default false: add after the last rung."
    replace: Boolean
  }

  input AddCompSpareRungInput {
    "The rung this spare stands in for."
    rungUuid: ID!
    "A climb on the comp's board the caller can read."
    climbUuid: String!
    mirrored: Boolean
  }

  input UpdateCompRungInput {
    rungUuid: ID!
    "Up to 16 characters; null clears it."
    gradeLabel: String
    mirrored: Boolean
  }

  input AddCompEntrantInput {
    categoryUuid: ID!
    divisionUuid: ID!
    "1 to 16 characters."
    screenName: String!
    "The climber agreed to show this name on gym screens."
    nameConsent: Boolean!
  }

  input CompEntrantLineInput {
    divisionUuid: ID!
    screenName: String!
  }

  "A pasted roster. All lines land or none do."
  input AddCompEntrantsInput {
    categoryUuid: ID!
    "Applies to every line."
    nameConsent: Boolean!
    "1 to 100 lines."
    entrants: [CompEntrantLineInput!]!
  }

  input UpdateCompEntrantInput {
    entrantUuid: ID!
    screenName: String
    divisionUuid: ID
    nameConsent: Boolean
  }

  extend type Query {
    "A gym's comps, soonest first. Staff see every comp; others see scheduled, live and finished comps on boards they can read."
    gymComps(gymUuid: ID!): [CompSummary!]!
    "A comp with everything staff need. Null for anyone who is not a host or judge of it."
    compSetup(compUuid: ID!): CompSetup
    "A comp as everyone sees it. Null for drafts, or when the caller cannot read its gym or board."
    comp(compUuid: ID!): Comp
  }

  extend type Mutation {
    "Create a draft comp on a board of the gym. Requires gym edit access."
    createComp(input: CreateCompInput!): CompSetup!
    "Change a comp's details. Hosts only; not once cancelled."
    updateComp(input: UpdateCompInput!): CompSetup!
    "Draft to scheduled. Needs a start time and at least one category. Hosts only."
    scheduleComp(compUuid: ID!): CompSetup!
    "Cancel a draft or scheduled comp. Hosts only."
    cancelComp(compUuid: ID!): CompSetup!
    "Invite a judge. Hosts only."
    addCompJudge(compUuid: ID!, userId: ID!): CompSetup!
    "Remove a judge. Hosts only."
    removeCompJudge(compUuid: ID!, userId: ID!): CompSetup!

    addCompCategory(input: AddCompCategoryInput!): CompSetup!
    updateCompCategory(input: UpdateCompCategoryInput!): CompSetup!
    "The full list of the comp's category uuids in their new order."
    reorderCompCategories(compUuid: ID!, categoryUuids: [ID!]!): CompSetup!
    "Draft categories only."
    deleteCompCategory(categoryUuid: ID!): CompSetup!
    """
    ready true: draft to ready, once the category has at least one rung, at least
    one division, and every division starts on a rung of the ladder. ready false:
    back to draft for more changes.
    """
    setCompCategoryReady(categoryUuid: ID!, ready: Boolean!): CompSetup!

    addCompDivision(input: AddCompDivisionInput!): CompSetup!
    updateCompDivision(input: UpdateCompDivisionInput!): CompSetup!
    "Only a division with no entrants."
    deleteCompDivision(divisionUuid: ID!): CompSetup!

    "Copy a playlist's climbs onto the ladder at the category angle. Draft categories only."
    importCompLadder(input: ImportCompLadderInput!): CompLadderImport!
    "The full list of the ladder's rung uuids (no spares) in their new order. Spares follow their rung."
    reorderCompRungs(categoryUuid: ID!, rungUuids: [ID!]!): CompSetup!
    addCompSpareRung(input: AddCompSpareRungInput!): CompSetup!
    updateCompRung(input: UpdateCompRungInput!): CompSetup!
    "Removes the rung and its spares; the rungs after it move up one."
    removeCompRung(rungUuid: ID!): CompSetup!

    addCompEntrant(input: AddCompEntrantInput!): CompSetup!
    addCompEntrants(input: AddCompEntrantsInput!): CompSetup!
    updateCompEntrant(input: UpdateCompEntrantInput!): CompSetup!
    "The full list of the category's entrant uuids in running order."
    setCompRunningOrder(categoryUuid: ID!, entrantUuids: [ID!]!): CompSetup!
    "Check in, mark a no-show, or back to registered. withdrawn is refused here."
    setCompEntrantStatus(entrantUuid: ID!, status: CompEntrantStatus!): CompSetup!
    "Only while the category is draft or ready."
    removeCompEntrant(entrantUuid: ID!): CompSetup!
  }
`;

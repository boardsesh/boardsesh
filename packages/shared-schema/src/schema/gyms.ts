export const gymsTypeDefs = /* GraphQL */ `
  "Coordinates from an explicit authenticated address search; null when no unambiguous match is available."
  type GymAddressCoordinates {
    latitude: Float!
    longitude: Float!
  }

  "A city or town from the locally hosted GeoNames gazetteer."
  type PlaceSuggestion {
    id: Int!
    name: String!
    region: String!
    country: String!
    countryCode: String!
    latitude: Float!
    longitude: Float!
  }

  # ============================================
  # Gym Entity Types
  # ============================================

  enum GymMemberRole {
    "Full gym admin: edit details, manage members/boards."
    admin
    "Write access: edit gym details only. No membership/board management, no delete."
    editor
    "Plain member (social membership; no edit access)."
    member
  }

  enum GymClaimMethod {
    "Verified control of an email at the gym's website domain."
    domain
    "Awaiting a Boardsesh admin's review."
    admin
  }

  enum GymClaimStatus {
    pending
    approved
    denied
    "An admin-review claim nobody decided within 30 days, or a domain link that went unused."
    expired
    "An approved claim a Boardsesh admin took back (revertGymClaim). The gym is unclaimed again."
    revoked
  }

  "Outcome of a requestGymClaim call, so clients can show the right next step."
  enum GymClaimRequestStatus {
    "A verification email was sent to the claimant's work address."
    email_sent
    "The claim is queued for a Boardsesh admin to review, and the claimant gets emailed the outcome either way. Mailing the team is best-effort on top of that queue, not a guarantee, so don't promise the claimant a reply."
    admin_review
    "The claim was approved on the spot — the gym was an unclaimed listing and auto-approval is on. The claimant already manages the gym."
    approved
  }

  """
  One board-type + angle pair present at a gym, for the directory's board chips.
  Deliberately minimal: a card renders "Kilter 40°", nothing else. Distinct pairs
  only, so two Kilter boards both at 40° collapse into one summary.
  """
  type GymBoardSummary {
    "Board type (kilter, tension, moonboard, ...)"
    boardType: String!
    "Board angle in degrees"
    angle: Int!
  }

  """
  The viewer's own ownership claim on a gym that hasn't been resolved yet.
  Viewer-scoped: null for signed-out viewers and for anyone with no live claim.
  """
  type MyGymClaim {
    "Claim row id."
    id: ID!
    "How it gets verified: an emailed domain link, or a Boardsesh admin's review."
    method: GymClaimMethod!
    "ISO timestamp of when the claim was filed."
    createdAt: String!
  }

  """
  Who runs a gym listing. The same for every viewer.
  """
  enum GymListingState {
    "Synced from an upstream board provider; nobody has claimed it yet."
    UNCLAIMED
    "Owned by a climber who did not claim it, usually by naming the gym while setting up a board."
    CLIMBER_LISTED
    "Owned through an approved claim or an admin handover: the gym runs it."
    RUN_BY_GYM
  }

  """
  Why a gym's owner can't delete it themselves. Our team removes it instead,
  after a Report a problem.
  """
  enum GymDeleteBlocker {
    "The owner runs the gym through an approved claim or an admin handover."
    CLAIMED
    "A board someone else owns is listed at the gym, a synced board included."
    OTHER_BOARDS
  }

  """
  A physical gym location that can contain multiple boards.
  """
  type Gym {
    "Unique identifier"
    uuid: ID!
    "URL slug for this gym"
    slug: String
    "Owner user ID"
    ownerId: ID!
    "Owner display name"
    ownerDisplayName: String
    "Owner avatar URL"
    ownerAvatarUrl: String
    "Gym name"
    name: String!
    "Optional description"
    description: String
    "Opening hours as free text the gym maintains itself, line breaks kept (no structured per-day model)."
    hours: String
    "ISO timestamp of the last time someone with edit access confirmed the hours. Shown publicly so a stale schedule reads as stale."
    hoursUpdatedAt: String
    "Physical address"
    address: String
    "Website URL (used for domain-verified ownership claims)"
    website: String
    "Contact email"
    contactEmail: String
    "Contact phone"
    contactPhone: String
    "GPS latitude"
    latitude: Float
    "GPS longitude"
    longitude: Float
    "Whether publicly visible"
    isPublic: Boolean!
    "Whether this gym appears in discovery. False keeps direct links readable."
    isListed: Boolean!
    "Image URL"
    imageUrl: String
    "Square gym logo (transparent brand mark) for the kiosk and embeds — distinct from imageUrl, which is the gym photo."
    logoUrl: String
    "Kiosk/embed brand primary colour as #RRGGBB (null when unset)."
    brandPrimaryColor: String
    "Kiosk/embed brand accent colour as #RRGGBB (null when unset)."
    brandAccentColor: String
    "Kiosk/embed brand background colour as #RRGGBB (null when unset)."
    brandBackgroundColor: String
    "When created"
    createdAt: String!
    "Number of linked boards"
    boardCount: Int!
    "Distinct board types at this gym (kilter, tension, ...) — for filtering and badges"
    boardTypes: [String!]!
    "Distinct board-type + angle pairs at this gym, for directory board chips. Ordered by board type then angle and capped, so a gym with a wall of boards returns a bounded list."
    boardSummaries: [GymBoardSummary!]!
    "Number of members"
    memberCount: Int!
    "Number of followers"
    followerCount: Int!
    "Number of comments"
    commentCount: Int!
    "Whether the current user follows this gym"
    isFollowedByMe: Boolean!
    "Whether the current user is a member"
    isMember: Boolean!
    "Current user's role (null if not a member/owner)"
    myRole: GymMemberRole
    "Whether the current viewer may edit this gym (owner, gym admin, gym editor, or community admin/leader for one of its board types)"
    canEdit: Boolean!
    "Whether the current viewer may grant/revoke write access to other users (owner, gym admin, or community admin/leader for one of its board types)"
    canGrantAccess: Boolean!
    "Whether the current viewer may start an ownership claim for this gym (signed-in and not already the owner/gym admin)"
    canClaim: Boolean!
    "Whether a real person owns this gym, as opposed to the system import user. Viewer-independent — unlike canClaim, which is false for every signed-out viewer."
    isClaimed: Boolean!
    "Who runs this listing: not claimed yet, added by a climber, or run by the gym. Viewer-independent."
    listingState: GymListingState!
    """
    Whether this gym's website can drive the self-service email claim: a real
    (non-free-provider) domain that the gym's OWNER put on the listing. Mirrors
    the two refusals in requestGymClaim, so a claim UI can open the form that
    can actually succeed instead of dead-ending on submit. Viewer-independent —
    unlike canClaim, this says nothing about who is asking.
    """
    canClaimByDomain: Boolean!
    """
    The viewer's own unresolved claim on this gym, so a claimant who already
    filed sees "under review" instead of the claim call-out. A lazy field
    resolver with its own query — deliberately NOT part of enrichGym, which
    already fires ~9 round trips per gym and runs per row for up to 50 rows.
    Only the web gym page selects it; GYM_FIELDS leaves it out, which is why it
    is nullable.
    """
    myPendingClaim: MyGymClaim
    """
    Whether the viewer may delete this gym as its owner: they listed it as a
    climber (not through a claim or handover) and no one else's board is
    listed at it. False for everyone but the owner, at no cost. A global
    admin may delete any gym regardless; this field does not say so. Not in
    GYM_FIELDS.
    """
    canDelete: Boolean!
    """
    Why the owner can't delete this gym, so the app can offer "Ask us to
    remove it" instead. Null when they can, and for everyone but the owner.
    """
    deleteBlocker: GymDeleteBlocker
  }

  """
  Paginated list of gyms.
  """
  type GymConnection {
    "List of gyms"
    gyms: [Gym!]!
    "Total number of gyms"
    totalCount: Int!
    "Whether more gyms are available"
    hasMore: Boolean!
  }

  "Where a gym came from: an upstream provider sync or a Boardsesh user."
  enum GymOwnerType {
    "System-synced from an upstream board provider (Boardsesh catalog)."
    SYSTEM
    "Created by a Boardsesh user."
    USER
  }

  """
  A live gym that resembles one the user is about to create — surfaced so they
  can view or claim it instead of making a duplicate.
  """
  type SimilarGym {
    "Unique identifier"
    uuid: ID!
    "URL slug for this gym"
    slug: String
    "Gym name"
    name: String!
    "Physical address"
    address: String
    "Website URL (used for domain-verified ownership claims)"
    website: String
    "Distance in metres from the supplied coordinates; null when no coordinates were given."
    distanceMeters: Float
    "Whether this gym came from an upstream provider sync (SYSTEM) or a user (USER)."
    ownerType: GymOwnerType!
    "Whether the current viewer can start an ownership claim for this gym."
    isClaimable: Boolean!
    """
    Whether this gym's website can drive the self-service email claim: a real
    (non-free-provider) domain that the gym's OWNER put on the listing. Mirrors
    the two refusals in requestGymClaim. Answers a different question from
    isClaimable, which is about the viewer's standing, not the website.
    """
    canClaimByDomain: Boolean!
    "Upstream provider origins for a synced gym (e.g. \\"kilter\\", \\"tension\\"), from source-key prefixes. Empty for user-created gyms."
    providerOrigins: [String!]!
  }

  """
  Why a board is a candidate to attach to a gym in strayBoardsForGym.
  """
  enum StrayBoardReason {
    "The board sits on a listing that was merged into this gym."
    MERGED_TWIN
    "The board is physically within ~150 m of this gym but isn't linked to it."
    NEARBY
  }

  """
  A board that probably belongs to a gym but isn't linked to it yet — either it
  followed a listing that got merged into this gym, or it sits at the gym's
  coordinates while unlinked or attached to a synced (SYSTEM) listing. Public,
  unlinked boards owned by another person are candidates only for an in-scope
  platform admin who can read their location.
  """
  type StrayBoard {
    "The board's unique identifier."
    uuid: ID!
    "The board's display name."
    name: String!
    "Board type (kilter, tension, moonboard, ...)."
    boardType: String!
    "Board angle in degrees."
    angle: Int!
    "The gym this board is currently linked to (a merged twin or a synced listing); null when unlinked."
    currentGymUuid: ID
    "Name of the gym this board is currently linked to; null when unlinked."
    currentGymName: String
    "Metres from this gym's location to the board; null when either lacks coordinates."
    distanceMeters: Float
    "Why this board is a candidate for this gym."
    reason: StrayBoardReason!
    "True when attaching this board empties the auto-synced listing it sits on, which then folds into this gym. False for an unlinked board, and for a listing that never folds (already merged, or owned by a person)."
    isLastBoardAtCurrentGym: Boolean!
  }

  """
  A member of a gym.
  """
  type GymMember {
    "User ID"
    userId: ID!
    "Display name"
    displayName: String
    "Avatar URL"
    avatarUrl: String
    "Role in the gym"
    role: GymMemberRole!
    "When the member joined"
    createdAt: String!
  }

  """
  Paginated list of gym members.
  """
  type GymMemberConnection {
    "List of members"
    members: [GymMember!]!
    "Total number of members"
    totalCount: Int!
    "Whether more members are available"
    hasMore: Boolean!
  }

  "Input for creating a gym."
  input CreateGymInput {
    "Optional UUID for retries of the same save by this account. Cannot be combined with boardUuid."
    clientMutationId: ID
    "Gym name"
    name: String!
    "Optional description"
    description: String
    "Opening hours; nonblank hours receive a confirmation timestamp."
    hours: String
    "Physical address"
    address: String
    "Website URL"
    website: String
    "Contact email"
    contactEmail: String
    "Contact phone"
    contactPhone: String
    "GPS latitude"
    latitude: Float
    "GPS longitude"
    longitude: Float
    "Whether publicly visible (default true)"
    isPublic: Boolean
    "Whether listed in discovery (default true)"
    isListed: Boolean
    "Image URL"
    imageUrl: String
    "Optional board UUID to link on creation"
    boardUuid: String
    """
    How createGym treats similar gyms that are already listed (the same ones
    findSimilarGyms returns). Absent means REJECT_IF_FOUND: the create is refused
    with GYM_SIMILAR_EXISTS, whose extensions.candidates are SimilarGym objects.
    """
    duplicateCheck: GymDuplicateCheckInput
  }

  """
  How createGym treats similar gyms that already exist.
  """
  enum GymDuplicateCheckMode {
    "Refuse when any similar gym is listed."
    REJECT_IF_FOUND
    """
    The climber saw the similar gyms and said theirs is a different one. Refuse
    only for a similar gym missing from acknowledgedGymUuids.
    """
    CONFIRMED_SEPARATE
  }

  """
  createGym's duplicate check.
  """
  input GymDuplicateCheckInput {
    "What to do when similar gyms exist."
    mode: GymDuplicateCheckMode!
    """
    With CONFIRMED_SEPARATE: the gyms the climber was shown and said are not
    theirs. At most 50 (the server refuses more); a client that showed more
    keeps the most recent 50.
    """
    acknowledgedGymUuids: [ID!]
  }

  """
  Input for updating a gym.
  """
  input UpdateGymInput {
    "Gym UUID to update"
    gymUuid: ID!
    "New name"
    name: String
    "New slug"
    slug: String
    "New description"
    description: String
    "New free-text opening hours. Writing this stamps hoursUpdatedAt; pass null to clear both."
    hours: String
    "New address"
    address: String
    "New website URL"
    website: String
    "New contact email"
    contactEmail: String
    "New contact phone"
    contactPhone: String
    "New GPS latitude"
    latitude: Float
    "New GPS longitude"
    longitude: Float
    "New visibility"
    isPublic: Boolean
    "Whether listed in discovery"
    isListed: Boolean
    "New image URL"
    imageUrl: String
    "Square gym logo (transparent brand mark) for the kiosk and embeds — distinct from imageUrl, the gym photo. Pass null to clear it."
    logoUrl: String
    "Kiosk/embed brand primary colour as #RRGGBB. Pass null to clear it."
    brandPrimaryColor: String
    "Kiosk/embed brand accent colour as #RRGGBB. Pass null to clear it."
    brandAccentColor: String
    "Kiosk/embed brand background colour as #RRGGBB. Pass null to clear it."
    brandBackgroundColor: String
  }

  """
  Input for adding a member to a gym.
  """
  input AddGymMemberInput {
    "Gym UUID"
    gymUuid: ID!
    "User ID to add"
    userId: ID!
    "Role for the new member"
    role: GymMemberRole!
  }

  """
  Input for removing a member from a gym.
  """
  input RemoveGymMemberInput {
    "Gym UUID"
    gymUuid: ID!
    "User ID to remove"
    userId: ID!
  }

  """
  Input for following/unfollowing a gym.
  """
  input FollowGymInput {
    "Gym UUID"
    gymUuid: ID!
  }

  """
  Input for listing current user's gyms.
  """
  input MyGymsInput {
    "Include gyms the user follows"
    includeFollowed: Boolean
    "Include gyms covered by the viewer’s community admin or leader role."
    includeManaged: Boolean
    "Max gyms to return"
    limit: Int
    "Offset for pagination"
    offset: Int
  }

  "A public canonical venue URL and its last content update, without private gym fields."
  type GymSitemapEntry {
    slug: String!
    updatedAt: String!
  }

  "Input for searching gyms."
  input SearchGymsInput {
    "Search query"
    query: String
    "Filter to gyms that have a board of one of these types (OR)"
    boardTypes: [String!]
    "Filter to gyms that have a board with one of these layout ids (OR). Combined with boardTypes/sizeIds, all must match the same board."
    layoutIds: [Int!]
    "Filter to gyms that have a board with one of these size ids (OR). Combined with boardTypes/layoutIds, all must match the same board."
    sizeIds: [Int!]
    "Filter to gyms that have a board set to one of these angles in degrees (OR). Combined with boardTypes/layoutIds/sizeIds, all must match the same board: a gym asking for a Kilter Homewall at 40 degrees is not matched by one owning a Homewall at 25 plus, separately, something else at 40."
    angles: [Int!]
    "Only gyms with two or more distinct board types"
    multiBoardTypeOnly: Boolean
    "Only gyms that have a URL slug, i.e. that can be linked to at /gym/[slug]. Opt-in: omitting it leaves the emitted SQL untouched for existing callers."
    requireSlug: Boolean
    "Only gyms with valid geographic coordinates. Opt-in; excludes personal walls without a location."
    requireLocation: Boolean
    "Show claimed gyms first, preserving the existing order within each group. Opt-in; other callers keep their current ordering."
    prioritizeClaimed: Boolean
    "Latitude for proximity search"
    latitude: Float
    "Longitude for proximity search"
    longitude: Float
    "Radius in km for proximity search (default 50)"
    radiusKm: Float
    "Max results to return"
    limit: Int
    "Offset for pagination"
    offset: Int
  }

  """
  Input for finding gyms that resemble one the user is about to create (dedup
  suggestions). Coordinates are optional — with them the match adds proximity
  tiers; without them it falls back to name-only matching.
  """
  input FindSimilarGymsInput {
    "Proposed gym name to match against existing gyms."
    name: String!
    "Optional latitude for proximity matching."
    latitude: Float
    "Optional longitude for proximity matching."
    longitude: Float
  }

  """
  Input for listing gym members.
  """
  input GymMembersInput {
    "Gym UUID"
    gymUuid: ID!
    "Max members to return"
    limit: Int
    "Offset for pagination"
    offset: Int
  }

  """
  Input for linking a board to a gym.
  """
  input LinkBoardToGymInput {
    "Board UUID"
    boardUuid: ID!
    "Gym UUID (null to unlink)"
    gymUuid: String
  }

  """
  Input for attaching a stray board (from strayBoardsForGym) to a gym. Unlike
  linkBoardToGym, the caller need not own the board — the gate is edit access to
  the target gym plus the board actually being a stray candidate for it.
  """
  input AttachBoardToGymInput {
    "Gym UUID to attach the board to"
    gymUuid: ID!
    "Stray board UUID to attach"
    boardUuid: ID!
    "False prevents merging an emptied source gym. Omitted preserves legacy behavior."
    allowSourceGymMerge: Boolean
    "The source gym the user saw; null means unlinked. A changed source rejects the move."
    expectedCurrentGymUuid: ID
  }

  """
  Input for removing a board from a gym's listing. The gate is edit access to the
  gym; the board must currently be listed at it. Clears the link only — the board
  itself is untouched and stays its owner's.
  """
  input DetachBoardFromGymInput {
    "Gym UUID to detach the board from"
    gymUuid: ID!
    "Board UUID to detach"
    boardUuid: ID!
  }

  """
  Input for granting a user write (editor) access to a gym.
  """
  input GrantGymWriteAccessInput {
    "Gym UUID"
    gymUuid: ID!
    "User ID to grant write access to"
    userId: ID!
  }

  """
  Input for revoking a user's write (editor) access to a gym.
  """
  input RevokeGymWriteAccessInput {
    "Gym UUID"
    gymUuid: ID!
    "User ID to revoke write access from"
    userId: ID!
  }

  """
  Input for requesting ownership of a gym.
  """
  input RequestGymClaimInput {
    "Gym UUID to claim"
    gymUuid: ID!
    "Work email at the gym's website domain (domain-verified path). Omit to request admin review."
    claimEmail: String
    "Optional note to the reviewer (admin-review path)."
    message: String
  }

  """
  Result of requesting a gym claim.
  """
  type RequestGymClaimResult {
    "Which path the claim took."
    status: GymClaimRequestStatus!
    "The address a verification email was sent to (domain path only)."
    email: String
  }

  """
  A pending or resolved gym ownership claim (admin queue).
  """
  type GymClaim {
    "Claim ID"
    id: ID!
    "The gym being claimed"
    gymUuid: ID!
    "Gym name (denormalized for the admin queue)"
    gymName: String!
    "Claimant user ID"
    claimantUserId: ID!
    "Claimant display name"
    claimantDisplayName: String
    "Claimant avatar URL"
    claimantAvatarUrl: String
    "How the claim was made"
    method: GymClaimMethod!
    "Current status"
    status: GymClaimStatus!
    "Email address (domain path)"
    claimEmail: String
    "Note to reviewer (admin path)"
    message: String
    "When the claim was created"
    createdAt: String!
    "Admin queue only: days since the claimant's account was created."
    claimantAccountAgeDays: Int
    "Admin queue only: how many climbs the claimant has logged."
    claimantTickCount: Int
    "Admin queue only: how many other live gyms the claimant owns or is an admin of."
    claimantGymsHeld: Int
    "Auto-approved list only: when the claim took the gym."
    approvedAt: String
  }

  """
  Paginated list of gym claims.
  """
  type GymClaimConnection {
    "List of claims"
    claims: [GymClaim!]!
    "Total number of claims"
    totalCount: Int!
    "Whether more claims are available"
    hasMore: Boolean!
  }

  """
  Decision for reviewing a gym claim.
  """
  enum GymClaimDecision {
    approve
    deny
  }

  """
  Input for an admin reviewing a pending gym claim.
  """
  input ReviewGymClaimInput {
    "Claim ID to review"
    claimId: ID!
    "Whether to approve (transfer ownership) or deny"
    decision: GymClaimDecision!
  }

  """
  Input for taking back an approved gym claim (global admin only).
  """
  input RevertGymClaimInput {
    "The approved claim to take back (the id the admin queue and the daily digest use)"
    claimId: ID!
    "Why, for the ownership audit trail. Optional."
    reason: String
  }

  """
  What revertGymClaim did.
  """
  type RevertGymClaimResult {
    "The reverted claim"
    claimId: ID!
    "The gym, now unclaimed"
    gymUuid: ID!
    "The gym's name"
    gymName: String!
    "Gym members and editors removed: the claimant's own row and everyone added since the claim"
    removedMemberCount: Int!
  }

  """
  Input for listing pending gym claims (admin only).
  """
  input PendingGymClaimsInput {
    "Max claims to return"
    limit: Int
    "Offset for pagination"
    offset: Int
  }

  """
  Input for listing claims that approved themselves (admin only).
  """
  input AutoApprovedGymClaimsInput {
    "Max claims to return"
    limit: Int
    "Offset for pagination"
    offset: Int
    "Only this claim, for the daily digest's revert link. A claim that didn't approve itself comes back as an empty list."
    claimId: ID
  }

  # ============================================
  # Gym Insights (owner activity dashboard)
  # ============================================

  """
  One climb from the gym's top-10 for the current window, ranked by ascents.
  A row is keyed by (climbUuid, boardType, angle) — the same key board_climb_stats
  uses — so the same holds set at two angles shows as two rows with their own
  grades. \`name\` and \`gradeName\` are best-effort: a climb missing its catalog
  row (unsynced) or its consensus grade (MoonBoard, too few ascents) returns null
  and the UI falls back gracefully.
  """
  type GymTopClimb {
    "The climb's UUID."
    climbUuid: ID!
    "Board type (kilter, tension, moonboard, ...)."
    boardType: String!
    "The angle the ticks were logged at."
    angle: Int!
    "Climb display name (null when the catalog row is missing)."
    name: String
    "Consensus grade name, e.g. \\"V4\\" (null when no grade is resolvable)."
    gradeName: String
    "Ascents (flash + send) on this climb in the current window."
    ascentCount: Int!
  }

  """
  Ascents bucketed by day of week for the current window. \`dayOfWeek\` follows
  Postgres EXTRACT(DOW): 0 = Sunday … 6 = Saturday. Only days with at least one
  ascent appear; the UI fills the missing days with zero.

  Bucketing is by UTC day: \`climbed_at\` is a naive (no-timezone) timestamp and
  EXTRACT(DOW) reads it as-is, so a gym has no local-time correction. For a gym
  west of UTC a Friday-evening send can land in Saturday's bucket. This is the
  accepted v1 behaviour — there is no per-gym timezone yet; gym-local bucketing
  is a possible follow-up once a timezone is stored.
  """
  type GymDayActivity {
    "Day of week (UTC), 0 = Sunday … 6 = Saturday."
    dayOfWeek: Int!
    "Ascents (flash + send) on that weekday in the current window."
    ascentCount: Int!
  }

  """
  The two deltable counts for one window (current or previous). Kept separate
  from the top-climb / busiest-day lists because only these scalars feed the
  week-over-week deltas; the lists are only rendered for the current window.
  """
  type GymStatsWindow {
    "Inclusive UTC boundary."
    startAt: String!
    "Exclusive UTC boundary."
    endAt: String!
    "Confirmed Boardsesh display events, including anonymous displays."
    displayCount: Int!
    "Eligible Boardsesh ticks, including attempts."
    tickCount: Int!
    "Distinct identified accounts from qualifying displays and ticks."
    uniqueClimbers: Int!
    "Total ascents (flash + send) on the gym's boards in this window."
    ascentCount: Int!
  }

  """
  A gym owner's activity snapshot for the current window and the window
  immediately before it (same length), for week-over-week deltas. Every
  aggregate is bounded to the gym's linked boards and the time window — no
  unbounded tick scans. \`topClimbs\` and \`busiestDays\` cover the CURRENT window
  only (that's all the dashboard renders). Requires gym edit access.
  """
  type GymReportingBoardConfig {
    uuid: ID!
    name: String!
  }

  type GymReportingBoard {
    uuid: ID!
    name: String!
    boardType: String!
    configurations: [GymReportingBoardConfig!]!
  }

  type GymReportingCoverage {
    "Inclusive UTC start of the 365-day descriptive observation interval, ending exclusively at asOf."
    observedSince: String!
    "Earliest eligible observed display in the checked interval, when known."
    firstDisplayAt: String
    "Earliest eligible observed tick with an exact timestamp in the checked interval."
    firstTickAt: String
    "Eligible records with an attested date and no trustworthy hour."
    dateOnlyCount: Int!
    "Date-only records whose possible occurrence crosses a window boundary."
    boundaryUncertainCount: Int!
    "Attributed ticks with no trustworthy occurrence time in the candidate scan."
    unknownTimeCount: Int!
    "The report includes activity scoped to boards currently linked to the gym."
    includesCurrentBoardHistory: Boolean!
    "Recorded sources cover only activity which meets their reporting rules."
    isPartial: Boolean!
  }

  enum GymReachCoverage {
    complete
    partial
    unavailable
  }

  type GymReachCount {
    "Count of available eligible records or people. Consult coverage before displaying zero."
    count: Int!
    coverage: GymReachCoverage!
  }

  type GymReachWindow {
    climbers: GymReachCount!
    "First recorded here in available eligible records. It may change when older history arrives."
    firstRecorded: GymReachCount!
    uncertainFirstRecorded: Int!
    sends: GymReachCount!
    sendLoggers: Int!
    "Distinct identified climber and gym-local date with a send."
    sessions: GymReachCount!
  }

  type GymReachReturn {
    returning: Int!
    previousClimbers: Int!
    "A return rate can be displayed only with complete coverage and a positive denominator."
    coverage: GymReachCoverage!
  }

  type GymReachWeek {
    "Gym-local Monday date in YYYY-MM-DD format."
    startDate: String!
    "Gym-local Sunday date in YYYY-MM-DD format."
    endDate: String!
    inProgress: Boolean!
    climbers: GymReachCount!
    sends: GymReachCount!
  }

  type GymReachOverview {
    "UTC start of the forward observation contract for every accepted gym."
    observationStartedAt: String
    "UTC start of the interval immediately before the previous period."
    baselineStartAt: String!
    current: GymReachWindow!
    previous: GymReachWindow!
    cameBack: GymReachReturn!
    previousCameBack: GymReachReturn!
    "Twelve gym-local Monday-start weeks, including the week in progress."
    weeklyTrend: [GymReachWeek!]!
  }

  type GymAngleActivityCounts {
    "Qualifying native ticks, including attempts."
    tickCount: Int!
    "Canonical native flashes and sends."
    sendCount: Int!
    "Confirmed Boardsesh displays."
    displayCount: Int!
  }

  type GymAngleUsageRow {
    angle: Int!
    distinctClimberCount: Int!
    "Distinct identified climber and definitely known gym-local date pairs."
    climberDayCount: Int!
    "Identified ticks in the period without a provable gym-local date."
    unresolvedLocalDateTickCount: Int!
    tickCount: Int!
    sendCount: Int!
    displayCount: Int!
  }

  type GymBoardAngleUsage {
    "An independently authorized physical LED board in the selected scope."
    boardUuid: ID!
    "Distinct identified climbers across all known angles on this physical board."
    knownAngleClimberCount: Int!
    "Recorded compatible angles, ordered by degrees."
    angles: [GymAngleUsageRow!]!
    "Activity with missing or unsupported recorded angles, excluded from ranking."
    unknownAngle: GymAngleActivityCounts!
  }

  enum GymBusyTimesStatus {
    ready
    zoneRequired
    historyUnavailable
    calendarUnavailable
  }

  type GymBusyWeekday {
    "ISO weekday, Monday 1 through Sunday 7."
    dayOfWeek: Int!
    "Completed covered dates of this weekday."
    eligibleDates: Int!
    "Sum of distinct identified climbers per eligible date."
    recordedClimbers: Int!
  }

  type GymBusyHour {
    "ISO weekday, Monday 1 through Sunday 7."
    dayOfWeek: Int!
    "Civil hour from 0 to 23 in the gym time zone."
    hour: Int!
    "Completed covered dates on which this local hour existed."
    eligibleDates: Int!
    "Sum of distinct identified climbers per eligible date and civil hour."
    recordedClimbers: Int!
  }

  type GymBusyTimes {
    status: GymBusyTimesStatus!
    "First nominal local date of the fixed 90-day interval."
    startDate: String
    "Last nominal local date of the fixed 90-day interval."
    endDate: String
    coveredDates: Int!
    firstCoveredDate: String
    "Identified confirmed display records with a trustworthy occurrence instant in covered dates."
    instantDisplays: Int!
    "Identified eligible ticks with a trustworthy occurrence instant in covered dates."
    instantTicks: Int!
    "Eligible identified date-only ticks that could have occurred in a covered date."
    dateOnlyRecords: Int!
    "Date-only ticks with no definite assignment to a covered date."
    unplacedDateOnlyRecords: Int!
    "Identified candidates with unproved time in the bounded source scan."
    unknownTimeRecords: Int!
    "At least one in-scope identified tick has no provable occurrence date, regardless of its saved timestamp."
    hasUnboundedUnknownTime: Boolean!
    "Seven weekday cells in ISO order."
    weekdays: [GymBusyWeekday!]!
    "168 weekday and civil-hour cells in ISO weekday then hour order."
    hours: [GymBusyHour!]!
  }

  type GymStats {
    gymName: String!
    boardUuid: ID
    boards: [GymReportingBoard!]!
    canManageBoardAliases: Boolean!
    asOf: String!
    timeZone: String!
    timeZoneConfigured: Boolean!
    coverage: GymReportingCoverage!
    reachOverview: GymReachOverview
    busyTimes: GymBusyTimes
    "The gym these stats are for."
    gymUuid: ID!
    "Window length in days (7 for the default week)."
    periodDays: Int!
    "Counts for the current window (last \`periodDays\` days)."
    current: GymStatsWindow!
    "Counts for the window immediately before the current one (same length)."
    previous: GymStatsWindow!
    "Top 10 climbs by ascents in the current window."
    topClimbs: [GymTopClimb!]!
    "Ascents per day of week in the current window (only non-empty days)."
    busiestDays: [GymDayActivity!]!
    "Recorded angle usage on eligible physical LED boards in the current window."
    angleUsage: [GymBoardAngleUsage!]!
  }

  """
  Input for the gym Insights query. \`period\` sets the window length: \`week\`
  (7 days, the default) or \`month\` (30 days). The comparison window is always the
  equally-long span immediately before it.
  """
  enum GymGradeInventoryKind {
    SPRAY_WALL
    LED_COLLECTION
  }

  enum GymGradeInventoryStatus {
    READY
    OWNER_ONLY
    WALL_UNAVAILABLE
    CHOOSE_COLLECTION
    COLLECTION_UNAVAILABLE
    COLLECTION_EMPTY
  }

  type GymGradeInventoryBoard {
    boardUuid: ID!
    physicalBoardUuid: ID!
    boardName: String!
    kind: GymGradeInventoryKind!
    status: GymGradeInventoryStatus!
    included: Boolean!
    variantCount: Int!
    collectionName: String
  }

  type GymGradeComparisonBucket {
    boardType: String!
    difficultyId: Int
    availableCount: Int!
    sendCount: Int!
  }

  type GymGradeComparison {
    gymUuid: ID!
    asOf: String!
    startAt: String!
    timeZone: String!
    availableCount: Int!
    sendCount: Int!
    grades: [GymGradeComparisonBucket!]!
    boards: [GymGradeInventoryBoard!]!
  }

  type GymGradeCollectionOption {
    uuid: ID!
    name: String!
  }

  type GymGradeCollectionPage {
    collections: [GymGradeCollectionOption!]!
    nextCursor: String
  }

  input GymGradeCollectionOptionsInput {
    gymUuid: ID!
    boardUuid: ID!
    search: String
    cursor: String
  }

  input SetGymGradeCollectionInput {
    gymUuid: ID!
    boardUuid: ID!
    playlistUuid: ID
  }

  input GymStatsInput {
    "The gym to report on. The caller must have gym edit access."
    gymUuid: ID!
    "An authorized physical board in the requested gym. Omit for all boards."
    boardUuid: ID
    "Window length: week (7 days, default), month (30 days) or quarter (90 days)."
    period: GymStatsPeriod
  }

  """
  Supported Insights window lengths.
  """
  enum GymStatsPeriod {
    "Rolling last 7 days."
    week
    "Rolling last 30 days."
    month
    "Rolling last 90 days."
    quarter
  }

  input SetGymReportingTimeZoneInput {
    gymUuid: ID!
    "A valid IANA zone, or null to clear the setting."
    timeZone: String
  }

  input SetGymReportingBoardAliasInput {
    gymUuid: ID!
    boardUuid: ID!
    "The verified physical board root. Null removes the existing relationship."
    rootBoardUuid: ID
  }

  # ============================================
  # Gym Duplicate Review (admin only)
  # ============================================

  "Who owns a gym row in the duplicate queue: the system import user, or a real person. (Distinct from GymOwnerType, which the similar-gyms search uses with SYSTEM/USER casing.)"
  enum DuplicateGymOwnerType {
    "Owned by the system import user (a synced public listing)."
    system
    "Owned by a real Boardsesh user."
    user
  }

  "The strongest ownership-claim state on a gym row."
  enum GymClusterClaimStatus {
    "No claim on file."
    none
    "A claim is awaiting review or verification."
    pending
    "A claim was approved (ownership transferred)."
    approved
  }

  "How tightly a candidate duplicate cluster's members sit together."
  enum DuplicateClusterTier {
    "Every member within 20 m — almost certainly the same wall."
    A
    "Members within 150 m — the observed cross-provider coordinate-drift band."
    B
  }

  "One gym row inside a candidate duplicate cluster, with the signals an admin needs to pick the survivor."
  type DuplicateGymMember {
    "Gym UUID (always a live, canonical row)."
    gymUuid: ID!
    "Gym name."
    name: String!
    "Physical address (if known)."
    address: String
    "Whether the system import user or a real user owns this row."
    ownerType: DuplicateGymOwnerType!
    "Strongest ownership-claim state on this row."
    claimStatus: GymClusterClaimStatus!
    "Distinct location-sync provider origins (source_key prefixes: kilter, tension, ...)."
    providerOrigins: [String!]!
    "Linked, non-deleted boards."
    boardCount: Int!
    "Followers."
    followerCount: Int!
    "Members."
    memberCount: Int!
    "Live kiosks."
    kioskCount: Int!
    "Ownership claims on file (any status)."
    claimCount: Int!
    "When created."
    createdAt: String!
    "GPS latitude."
    latitude: Float!
    "GPS longitude."
    longitude: Float!
    "Distance in metres from this row to the cluster's suggested canonical survivor."
    distanceToCanonicalMeters: Float!
    "Whether the rule pre-selects this row as the canonical survivor (claimed/user-owned over system, then completeness/oldest)."
    isSuggestedCanonical: Boolean!
  }

  "A candidate cluster of live gym rows that look like the same physical location."
  type DuplicateGymCluster {
    "Stable identity (hash of the sorted member gym ids). Dismissals key on this."
    signature: String!
    "How tightly the members sit together."
    tier: DuplicateClusterTier!
    "The shared normalized name."
    normalizedName: String!
    "The rule's suggested canonical survivor (an admin may override)."
    suggestedCanonicalGymUuid: ID!
    "Largest pairwise distance in metres between any two members."
    maxDistanceMeters: Float!
    "The cluster's member rows."
    members: [DuplicateGymMember!]!
  }

  "Paginated list of candidate duplicate clusters."
  type DuplicateGymClusterConnection {
    "The clusters."
    clusters: [DuplicateGymCluster!]!
    "Total number of clusters (after dismissals are excluded)."
    totalCount: Int!
    "Whether more clusters are available."
    hasMore: Boolean!
  }

  "Input for listing candidate duplicate clusters (admin only)."
  input DuplicateGymClustersInput {
    "Max clusters to return."
    limit: Int
    "Offset for pagination."
    offset: Int
  }

  "An alias-less, system-owned live gym with no location-sync source — an orphan for the audit list."
  type OrphanGym {
    "Gym UUID."
    gymUuid: ID!
    "URL slug (null when unset — link via the uuid instead)."
    slug: String
    "Gym name."
    name: String!
    "Physical address (if known)."
    address: String
    "Linked, non-deleted boards."
    boardCount: Int!
    "Followers."
    followerCount: Int!
    "Members."
    memberCount: Int!
    "Live kiosks."
    kioskCount: Int!
    "When created."
    createdAt: String!
  }

  "Paginated list of orphan gyms (list-only, no actions)."
  type OrphanGymConnection {
    "The orphan gyms."
    gyms: [OrphanGym!]!
    "Total number of orphan gyms."
    totalCount: Int!
    "Whether more orphan gyms are available."
    hasMore: Boolean!
  }

  "Input for the orphan-gym audit list (admin only)."
  input OrphanGymsInput {
    "Max gyms to return."
    limit: Int
    "Offset for pagination."
    offset: Int
  }

  "Input for merging duplicate gyms into a canonical survivor (admin only)."
  input MergeGymsInput {
    "The survivor gym UUID."
    canonicalGymUuid: ID!
    "The gym UUIDs to fold into the survivor."
    duplicateGymUuids: [ID!]!
    "Explicit acknowledgement required to keep a SYSTEM listing as the survivor over a user-owned or claim-approved duplicate. Rejected without it."
    allowSystemCanonicalOverride: Boolean
  }

  "A kiosk whose slug had to change during a merge — its printed install QR must be reprinted."
  type KioskSlugWarning {
    "Kiosk UUID."
    kioskUuid: ID!
    "Kiosk name."
    kioskName: String!
    "Slug before the merge."
    previousSlug: String!
    "Slug after the merge (suffixed to avoid a collision on the canonical gym)."
    newSlug: String!
  }

  "What one duplicate merge re-pointed onto the canonical gym."
  type GymMergeCounts {
    "Boards moved."
    boards: Int!
    "Follows moved (deduped)."
    follows: Int!
    "Members moved (deduped)."
    members: Int!
    "Claims moved onto the canonical."
    claims: Int!
    "Kiosks moved."
    kiosks: Int!
    "Comments moved."
    comments: Int!
  }

  "The result of folding one duplicate into the canonical."
  type GymMergeDuplicateResult {
    "The duplicate that was merged."
    duplicateGymUuid: ID!
    "What moved."
    counts: GymMergeCounts!
    "Kiosk slug changes the admin must surface."
    warnings: [KioskSlugWarning!]!
  }

  "The result of a mergeGyms call — one entry per merged duplicate."
  type MergeGymsResult {
    "The survivor gym UUID."
    canonicalGymUuid: ID!
    "Per-duplicate outcomes."
    results: [GymMergeDuplicateResult!]!
  }

  "Input for dismissing a candidate cluster (marks it not-a-duplicate; hides it from the queue)."
  input DismissGymClusterInput {
    "All member gym UUIDs of the cluster (order-independent; used to compute the signature)."
    gymUuids: [ID!]!
    "The suggested canonical member, recorded on the dismissal audit row."
    canonicalGymUuid: ID!
  }

  "Input for an owner-facing duplicate report: the gym being viewed and the listing the reporter believes is the same gym."
  input ReportGymDuplicateInput {
    "The gym the report is filed from (usually the one the reporter is viewing)."
    gymUuid: ID!
    "The other listing the reporter believes is the same gym."
    duplicateGymUuid: ID!
    "Optional free-text context for the admin who reviews the pair."
    note: String
  }

  "Outcome of a reportGymDuplicate call."
  type ReportGymDuplicateResult {
    "\`reported\` when the pair was surfaced to admins; \`already_reported\` when the same pair was flagged recently and no duplicate signal was sent."
    status: ReportGymDuplicateStatus!
  }

  enum ReportGymDuplicateStatus {
    reported
    already_reported
  }
`;

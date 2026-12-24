export const sessionTypeDefs = /* GraphQL */ `
  """
  Current realtime connection state for a session participant.
  """
  enum SessionConnectionState {
    CONNECTED
    RECONNECTING
  }

  """
  A user participating in a climbing session.
  """
  type SessionUser {
    "Stable participant identifier within this session"
    id: ID!
    "Display name"
    username: String!
    "Whether this user is the session leader (presentation/backward compatibility only)"
    isLeader: Boolean!
    "URL to user's avatar image"
    avatarUrl: String
    "Stable database user UUID (null for unauthenticated connections)"
    userId: ID
    "Realtime connection state for this participant"
    connectionState: SessionConnectionState!
  }

  """
  An active climbing session where users can collaborate on a queue.
  """
  type Session {
    "Unique session identifier"
    id: ID!
    "Optional name for the session"
    name: String
    "Board configuration path (board_name/layout_id/size_id/set_ids/angle)"
    boardPath: String!
    "Users currently in the session"
    users: [SessionUser!]!
    "Current queue state. Null for a non-member preview payload (see the session query resolver) or the HTTP path of createSession, which returns before the creator has joined via WebSocket."
    queueState: QueueState
    "Whether the current client is the session leader (presentation/backward compatibility only)"
    isLeader: Boolean!
    "Deprecated. Sessions are always-live; there is no driver. Always null. Removal of this field is DEFERRED pending the stale-bundle drain (workstream B7, reduced variant, 2026-07): a telemetry check found ~15-20 users/14d on cached mobile JS bundles whose JoinSession documents still select this field, and whole-document GraphQL validation means removing it would break join entirely for those clients. Re-check via last-14d Session Joined/Started events grouped by $app_build + ota_is_embedded; safe to remove once pre-2026-06-15 builds are ≈ 0. Do not remove without re-running that check."
    driverParticipantId: ID
      @deprecated(
        reason: "Sessions are always-live; there is no driver. Always null. Kept for stale clients (cached web bundles, un-OTA'd native apps); removal is telemetry-gated, see field description."
      )
    "Most recently observed BLE board serial for this session. Set when a participant pairs their phone to a physical board; broadcast as SessionBoardSerialChanged so late-joiners can auto-connect to the same board. Null when no board has been recorded."
    lastConnectedBoardSerial: String
    "Unique identifier for this client's connection"
    clientId: ID!
    "Backend-resolved participant id for the requesting client. For authenticated users this is the user UUID; for anonymous users it equals clientId. Use this (not the locally generated activeSession.participantId) for self-checks against broadcast participant ids — the backend always ignores client-supplied participantIds for security and uses this resolved value as the broadcast identity."
    participantId: ID!
    "Optional session goal text"
    goal: String
    "Optional free-text end-of-session recap (Strava-style description)"
    notes: String
    "Whether session is publicly discoverable"
    isPublic: Boolean!
    "When the session was started (ISO 8601)"
    startedAt: String
    "When the session was ended (ISO 8601)"
    endedAt: String
    "Whether session is exempt from auto-end"
    isPermanent: Boolean!
    "Hex color for multi-session display"
    color: String
    "Database user UUID of the climber who started this session. Null for non-members (the session query redacts it — see that resolver), for anonymously created sessions, and during the brief cleanup window where the live session outlives its durable row. Clients use it to tell a session they own from one they merely joined, so the destructive End action can be withheld from participants the server would reject anyway. It is NOT an authorization signal: endSession re-checks creator/leader server-side."
    createdByUserId: ID
  }

  """
  Durable session lifecycle status, independent of live presence. Backed by
  the persisted session row rather than Redis, so an ended session reads as
  ended even when no participants are currently connected. Lowercase values
  match the strings stored in board_sessions.status so resolvers and clients
  pass them through without mapping (same convention as TickStatus).
  """
  enum SessionStatus {
    "Live or dormant; safe for a client to restore on cold start"
    active
    "Explicitly ended, or auto-finished by the inactivity sweep"
    ended
  }

  extend type Query {
    "Rate-limited public invite details, including dormant sessions with an empty roster."
    sessionInvitePreview(sessionId: ID!): SessionInvitePreview!
  }

  """
  What a session invite link resolves to, for a page that has to explain the
  invite to someone who may not have the app. Lowercase values, same convention
  as SessionStatus.
  """
  enum SessionInviteState {
    "The session is running and at least one climber is connected"
    live
    "The session is running but nobody is connected right now (the host's phone is asleep or offline). Still joinable."
    dormant
    "The session was ended by its host or by the inactivity sweep"
    ended
    "No joinable session has this id"
    not_found
  }

  """
  The public face of a session invite: only what an invite page needs to say
  whose session it is and where. Readable without signing in by anyone holding
  the session id, so it carries no roster, no user ids, no email and no queue.
  Host, board and gym fields are null unless the state is live or dormant.
  """
  type SessionInvitePreview {
    "The session id that was asked about"
    sessionId: ID!
    "Where the session is in its life"
    state: SessionInviteState!
    "True for a joinable permanent gym session, false for every other state"
    isPermanent: Boolean!
    "Display name of whoever started the session. Null when they have none, or the session was started signed out."
    hostName: String
    "Name of the board the session runs on. Null when no board is attached or the board is not public."
    boardName: String
    "Board path the session runs on, the same value Session.boardPath returns to a link holder"
    boardPath: String
    "Name of the gym the board belongs to. Null when the board has no gym or the gym is not public."
    gymName: String
  }

  """
  A session that can be discovered by nearby users via GPS.
  """
  type DiscoverableSession {
    "Unique session identifier"
    id: ID!
    "Optional session name"
    name: String
    "Board configuration path"
    boardPath: String!
    "GPS latitude of the session location"
    latitude: Float!
    "GPS longitude of the session location"
    longitude: Float!
    "When the session was created (ISO 8601)"
    createdAt: String!
    "User ID of the session creator"
    createdByUserId: ID
    "Number of users currently in the session"
    participantCount: Int!
    "Distance from the querying user's location (meters)"
    distance: Float
    "Whether the session is still active"
    isActive: Boolean!
    "Optional session goal"
    goal: String
    "Whether session is publicly discoverable"
    isPublic: Boolean
    "Whether session is exempt from auto-end"
    isPermanent: Boolean
    "Hex color for multi-session display"
    color: String
  }

  """
  Input for creating a new climbing session.
  """
  input CreateSessionInput {
    "Partner workout to start atomically with this climber's session."
    appWorkoutId: ID
    "Initial queue and generated stage plan, committed with the new partner workout session."
    appWorkoutSeed: JSON
    audience: PrivacyResourceAudience
    "Board configuration path (e.g., 'kilter/1/1/1,2/40')"
    boardPath: String!
    "GPS latitude for session discovery"
    latitude: Float!
    "GPS longitude for session discovery"
    longitude: Float!
    "Optional session name"
    name: String
    "Whether this session should appear in nearby searches"
    discoverable: Boolean!
    "Optional session goal text"
    goal: String
    "Whether session is exempt from auto-end"
    isPermanent: Boolean
    "Board entity IDs for multi-board sessions"
    boardIds: [Int!]
    "Hex color for multi-session display"
    color: String
    "Whether the session shows up in live-sessions listings and on public board queue previews. Absent or null means public. Joining by invite link works either way."
    isPublic: Boolean
  }

  # ============================================
  # Session Summary Types
  # ============================================

  """
  Per-grade ascent breakdown for the session summary.
  """
  type SessionGradeCount {
    "Grade name (e.g., 'V5')"
    grade: String!
    "Total ascents at this grade (flash + send)."
    count: Int!
      @deprecated(
        reason: "Use flash + send. Kept additive so older mobile clients selecting { grade count } keep validating against the schema while they catch up."
      )
    "Flashes at this grade"
    flash: Int!
    "Sends (non-flash) at this grade"
    send: Int!
    "Failed attempts at this grade (implicit from multi-try sends)"
    attempt: Int!
  }

  """
  Hardest climb sent during a session.
  """
  type SessionHardestClimb {
    "Climb UUID"
    climbUuid: String!
    "Climb name"
    climbName: String!
    "Grade name"
    grade: String!
    "Lit-hold frames string, for rendering a board thumbnail (null for legacy climbs)"
    frames: String
    "Board layout id, needed to render the thumbnail"
    layoutId: Int
    "Board type the send was logged on (e.g. 'kilter', 'tension')"
    boardType: String
    "Board configuration to draw the thumbnail on. Populated by sessionSummary."
    renderBoard: RenderBoardConfig
    "Whether the send was on the mirrored climb"
    isMirror: Boolean
  }

  """
  Participant stats in a session summary.
  """
  type SessionParticipant {
    "User ID"
    userId: String
    "Display name"
    displayName: String
    "Avatar URL"
    avatarUrl: String
    "Total sends (flash + send)"
    sends: Int!
    "Total flashes"
    flashes: Int!
    "Total attempts"
    attempts: Int!
  }

  """
  Summary of a completed session including stats, grade distribution, and participants.
  """
  type SessionSummary {
    "Session ID"
    sessionId: ID!
    "Total successful sends"
    totalSends: Int!
    "Total flashes (first-try sends)"
    totalFlashes: Int!
    "Total attempts (including sends)"
    totalAttempts: Int!
    "Grade distribution with flash/send/attempt breakdown (count kept for back-compat)"
    gradeDistribution: [SessionGradeCount!]!
    "Hardest climb sent during the session"
    hardestClimb: SessionHardestClimb
    "Participants with their stats"
    participants: [SessionParticipant!]!
    "When the session started"
    startedAt: String
    "When the session ended"
    endedAt: String
    "Duration in minutes"
    durationMinutes: Int
    "Session goal text"
    goal: String
    "Free-text end-of-session recap (Strava-style description)"
    notes: String
  }

  """
  Input for updating a session's editable metadata. Used both by the
  end-of-session recap flow and by title editing. Omitting a field leaves it
  unchanged; passing null or an empty string clears it.
  """
  input UpdateSessionInput {
    "Session to update"
    sessionId: ID!
    "New session title. Omit to leave unchanged; null or empty string clears it."
    name: String
    "New end-of-session recap. Omit to leave unchanged; null or empty string clears it."
    notes: String
    "New visibility. Omit or null to leave unchanged. Private hides the session from live-sessions listings and public board queue previews; joining by invite link still works."
    isPublic: Boolean
  }

  """
  Result of an updateSession mutation, echoing the canonical post-update values.
  """
  type UpdateSessionResult {
    "Session that was updated"
    sessionId: ID!
    "Canonical session title after the update (null when cleared)"
    name: String
    "Canonical session recap after the update (null when cleared)"
    notes: String
    "Canonical visibility after the update"
    isPublic: Boolean!
  }

  # ============================================
  # Live Sessions
  # ============================================

  """
  Why a live session was listed for this viewer.
  """
  enum LiveSessionReason {
    "The viewer follows the session's creator or somebody on its live roster"
    FOLLOWING_USER
    "The session is on a board the viewer follows"
    FOLLOWED_BOARD
    "The session is on the board the viewer asked about"
    SELECTED_BOARD
  }

  """
  A climber shown on a live session card.
  """
  type LiveSessionUser {
    "Database user id"
    userId: ID!
    "Profile display name, falling back to the account name"
    displayName: String
    "Profile avatar, falling back to the account image"
    avatarUrl: String
  }

  """
  The board a live session is on. Only returned when the viewer may see the
  board: it is not deleted, and it is public or the viewer owns it.
  """
  type LiveSessionBoard {
    "Board uuid (user_boards.uuid)"
    uuid: ID!
    "Board name"
    name: String!
    "Board slug for /b/<slug> links"
    slug: String
    "Board type (kilter, tension, moonboard, ...)"
    boardType: String!
    "Name of the gym the board belongs to, when it has one and shows its location"
    gymName: String
  }

  """
  The climb currently on the wall in a live session. Redacted to catalog
  fields; only returned for public sessions.
  """
  type LiveSessionClimb {
    "Climb name"
    name: String!
    "Grade label"
    grade: String
  }

  """
  A session that is happening right now: explicitly started, not ended, and
  with somebody connected (or a dormant session touched in the last 20 minutes).
  """
  type LiveSession {
    "Session id — pass to joinSession"
    sessionId: ID!
    "Session name"
    name: String
    "Session goal text"
    goal: String
    "Hex color for multi-session display"
    color: String
    "When the session was started (ISO 8601)"
    startedAt: String!
    "Last durable activity on the session (ISO 8601)"
    lastActivity: String!
    "The climber who started the session"
    host: LiveSessionUser
    "Signed-in climbers on the live roster, followed climbers first, at most 5"
    participants: [LiveSessionUser!]!
    "Distinct participants on the live roster, including anonymous ones"
    participantCount: Int!
    "User ids on the live roster that the viewer follows"
    followedParticipantIds: [ID!]!
    "Whether the viewer started this session or is on its live roster"
    viewerIsMember: Boolean!
    "Whether the session is public"
    isPublic: Boolean!
    "The session's board, when the viewer may see it"
    board: LiveSessionBoard
    "Board type from the session's board path or board"
    boardType: String
    "Board angle from the session's board path or board"
    angle: Int
    "Logged sends (flash + send) in the session"
    sendCount: Int!
    "Logged flashes in the session"
    flashCount: Int!
    "Grade of the hardest logged send"
    hardestSendGrade: String
    "The climb on the wall right now (public sessions only)"
    currentClimb: LiveSessionClimb
    "Why this session was listed"
    reasons: [LiveSessionReason!]!
  }

  """
  One viewer-owned lap/event included in an Apple Health workout export.
  """
  type SessionHealthExportLap {
    "Tick UUID"
    tickUuid: ID!
    "Climb UUID"
    climbUuid: String!
    "Climb name"
    climbName: String
    "Grade name"
    grade: String
    "Tick status (flash, send, attempt)"
    status: String!
    "Number of attempts represented by this tick"
    attemptCount: Int!
    "Board type"
    boardType: String!
    "Climb angle"
    angle: Int
    "When the lap was logged"
    climbedAt: String!
  }

  """
  Viewer-specific export payload for writing a finished session to Apple Health.
  It intentionally contains only the requesting user's ticks and saved workout id.
  """
  type SessionHealthExport {
    "Session ID"
    sessionId: ID!
    "When the session started"
    startedAt: String
    "When the session ended"
    endedAt: String
    "Duration in minutes"
    durationMinutes: Int
    "Primary board type for this viewer's workout"
    boardType: String!
    "Viewer-owned sends"
    totalSends: Int!
    "Viewer-owned attempts, including the successful attempt on sends"
    totalAttempts: Int!
    "Hardest climb the viewer sent during the session"
    hardestClimb: SessionHardestClimb
    "Viewer-owned lap events"
    laps: [SessionHealthExportLap!]!
    "Existing Apple Health workout id saved for this viewer/session"
    healthKitWorkoutId: String
  }
`;

// Session types

import type { RenderBoardConfig } from './activity-feed';

export type SessionConnectionState = 'CONNECTED' | 'RECONNECTING';

export type SessionUser = {
  id: string;
  username: string;
  isLeader: boolean;
  avatarUrl?: string;
  /** Stable database user UUID (null for unauthenticated connections) */
  userId?: string | null;
  connectionState: SessionConnectionState;
};

export type SessionGradeCount = {
  grade: string;
  /** Total ascents (flash + send). Deprecated — kept additive for old clients. */
  count: number;
  flash: number;
  send: number;
  attempt: number;
};

export type SessionHardestClimb = {
  climbUuid: string;
  climbName: string;
  grade: string;
  /** Lit-hold frames string for rendering a thumbnail; null for legacy climbs. */
  frames?: string | null;
  /** Board layout id, needed to render the thumbnail. */
  layoutId?: number | null;
  /** Board type the send was logged on (e.g. 'kilter', 'tension'). */
  boardType?: string | null;
  /** Board to draw the thumbnail on — see `AscentFeedItem.renderBoard`. */
  renderBoard?: RenderBoardConfig | null;
  /** Whether the send was on the mirrored climb. */
  isMirror?: boolean | null;
};

export type SessionParticipant = {
  userId: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  sends: number;
  flashes: number;
  attempts: number;
};

export type SessionSummary = {
  sessionId: string;
  totalSends: number;
  totalFlashes: number;
  totalAttempts: number;
  gradeDistribution: SessionGradeCount[];
  hardestClimb?: SessionHardestClimb | null;
  participants: SessionParticipant[];
  startedAt?: string | null;
  endedAt?: string | null;
  durationMinutes?: number | null;
  goal?: string | null;
  notes?: string | null;
};

/** Canonical post-update values returned by the updateSession mutation. */
export type UpdateSessionResult = {
  sessionId: string;
  name?: string | null;
  notes?: string | null;
  isPublic: boolean;
};

/** Why a live session was listed for the viewer. */
export type LiveSessionReason = 'FOLLOWING_USER' | 'FOLLOWED_BOARD' | 'SELECTED_BOARD';

/** A climber on a live session card. */
export type LiveSessionUser = {
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
};

/** A live session's board — only when the viewer may see it. */
export type LiveSessionBoard = {
  uuid: string;
  name: string;
  slug: string | null;
  boardType: string;
  gymName: string | null;
};

/** The climb on the wall in a live session, redacted to catalog fields. */
export type LiveSessionClimb = {
  name: string;
  grade: string | null;
};

/** A session happening right now (followedLiveSessions / boardLiveSessions). */
export type LiveSession = {
  sessionId: string;
  name: string | null;
  goal: string | null;
  color: string | null;
  startedAt: string;
  lastActivity: string;
  host: LiveSessionUser | null;
  participants: LiveSessionUser[];
  participantCount: number;
  followedParticipantIds: string[];
  viewerIsMember: boolean;
  isPublic: boolean;
  board: LiveSessionBoard | null;
  boardType: string | null;
  angle: number | null;
  sendCount: number;
  flashCount: number;
  hardestSendGrade: string | null;
  currentClimb: LiveSessionClimb | null;
  reasons: LiveSessionReason[];
};

/** Max length of a session title (name), enforced by validation on write. */
export const SESSION_NAME_MAX_LENGTH = 100;

/** Max length of a session's free-text recap notes, enforced on write. */
export const SESSION_NOTES_MAX_LENGTH = 2000;

export type SessionHealthExportLap = {
  tickUuid: string;
  climbUuid: string;
  climbName?: string | null;
  grade?: string | null;
  status: string;
  attemptCount: number;
  boardType: string;
  angle?: number | null;
  climbedAt: string;
};

export type SessionHealthExport = {
  sessionId: string;
  startedAt?: string | null;
  endedAt?: string | null;
  durationMinutes?: number | null;
  boardType: string;
  totalSends: number;
  totalAttempts: number;
  hardestClimb?: SessionHardestClimb | null;
  laps: SessionHealthExportLap[];
  healthKitWorkoutId?: string | null;
};

/**
 * Durable session lifecycle status. Only 'active' and 'ended' are ever
 * written: live presence moved to Redis, so the abandoned 'inactive' value
 * survives only in the legacy DB CHECK (backend migration
 * 0005_session_status_tracking.sql). The sessionStatus resolver normalizes
 * any such legacy row to 'active'.
 */
export type SessionStatus = 'active' | 'ended';

/**
 * What a session invite link resolves to. `dormant` is a running session with
 * nobody connected (the host's phone is asleep or offline); it is still
 * joinable, which is why it is its own value and not `not_found`.
 */
export type SessionInviteState = 'live' | 'dormant' | 'ended' | 'not_found';

/**
 * The public face of a session invite, from the unauthenticated
 * `sessionInvitePreview` query. Deliberately small: no roster, no user ids, no
 * email. Host, board and gym fields are null unless the state is `live` or `dormant`.
 */
export type SessionInvitePreview = {
  sessionId: string;
  state: SessionInviteState;
  isPermanent: boolean;
  hostName: string | null;
  boardName: string | null;
  boardPath: string | null;
  gymName: string | null;
};

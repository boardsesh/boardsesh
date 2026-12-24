import { toBoardName } from '@boardsesh/board-config';
import { projectSessionBoardPath } from '../../../services/board-session-privacy';
import { redactQueueEvents } from '../../../services/privacy-queue-events';
import { canAccessResource } from '../../../services/privacy';
import type {
  ConnectionContext,
  EventsReplayResponse,
  SessionHealthExport,
  SessionInvitePreview,
  SessionStatus,
} from '@boardsesh/shared-schema';
import { eq } from 'drizzle-orm';
import { roomManager, type DiscoverableSession } from '../../../services/room-manager';
import { pubsub } from '../../../pubsub/index';
import {
  validateInput,
  requireSessionMember,
  requireAuthenticated,
  isSessionMember,
  applyRateLimit,
} from '../shared/helpers';
import { SessionIdSchema, LatitudeSchema, LongitudeSchema, RadiusMetersSchema } from '../../../validation/schemas';
import { generateSessionHealthExport, generateSessionSummary } from './session-summary';
import { getDistributedState } from '../../../services/distributed-state';
import { buildSessionPayload } from './helpers';
import { db } from '../../../db/client';
import { parseSessionBoardPath } from '../../../services/session-board';
import { sprayLayoutIsReadableWithCapability } from '../climbs/spray-read-access';
import { resolveSessionInvitePreview } from './invite-preview';
import { sessions } from '../../../db/schema';

export const sessionQueries = {
  /**
   * Get a session by ID
   * Returns session info including users and queue state
   */
  session: async (_: unknown, { sessionId }: { sessionId: string }, ctx: ConnectionContext) => {
    // Validate session ID
    validateInput(SessionIdSchema, sessionId, 'sessionId');
    if (!(await canAccessResource('session', sessionId, ctx.userId))) {
      return null;
    }

    // Dormant-session short circuit runs first, before any membership check:
    // an empty live roster means null regardless of who's asking. Mobile
    // relies on this null to tell a dormant-but-restorable session apart from
    // one that's actually ended — `sessionStatus` exists precisely for that
    // disambiguation via the durable row, since this query can't do it.
    // Fetch users explicitly so we can early-return without paying for the
    // remaining lookups, then hand the pre-resolved list to the helper.
    const users = await roomManager.getSessionUsers(sessionId);
    if (users.length === 0) {
      return null;
    }

    // Real gate: members get the current full payload (queue, leader flag,
    // board serial). Everyone else — including a stranger who only has the
    // session UUID — gets a redacted invite-preview: metadata plus the full
    // roster (mobile's join-confirmation screen shows who's climbing before
    // the user commits — see GET_SESSION), but no queue contents, leader
    // status, board serial, or creator id. `isSessionMember` is the
    // single-shot, non-throwing counterpart of `requireSessionMember` (no
    // retry/backoff — this is a read, not a race against `joinSession`
    // context propagation).
    //
    // `createdByUserId` is redacted for non-members even though the
    // un-redacted roster below already carries every *present* member's
    // `userId`: those two sets diverge the moment the creator disconnects
    // while the session lives on, and a stranger holding only the session
    // UUID has no business learning who started it.
    const isMember = await isSessionMember(ctx, sessionId);

    // `isLeader` is always false and `clientId` is empty for both branches:
    // this query never represents "the current WS connection controlling the
    // session" the way a mutation/subscription payload does. Participant ID
    // falls back through the helper's default
    // (ctx.participantId ?? ctx.connectionId ?? '').
    return buildSessionPayload(sessionId, ctx, {
      users,
      isLeader: false,
      clientId: '',
      ...(isMember ? {} : { queueState: null, lastConnectedBoardSerial: null, createdByUserId: null }),
    });
  },

  /**
   * Get buffered events since a sequence number for delta sync (Phase 2)
   * Used during reconnection to catch up on missed events
   */
  eventsReplay: async (
    _: unknown,
    { sessionId, sinceSequence }: { sessionId: string; sinceSequence: number },
    ctx: ConnectionContext,
  ): Promise<EventsReplayResponse> => {
    // Validate inputs
    validateInput(SessionIdSchema, sessionId, 'sessionId');

    // Verify user is a member of the session
    await requireSessionMember(ctx, sessionId);

    // Get events from buffer
    const events = await pubsub.getEventsSince(sessionId, sinceSequence);

    // Get current sequence from queue state
    const queueState = await roomManager.getQueueState(sessionId);

    return {
      events: await redactQueueEvents(events, ctx.userId, sessionId),
      currentSequence: queueState.sequence,
    };
  },

  /**
   * Find nearby sessions using GPS coordinates
   * Returns discoverable sessions within the specified radius
   */
  nearbySessions: async (
    _: unknown,
    { latitude, longitude, radiusMeters }: { latitude: number; longitude: number; radiusMeters?: number },
    ctx: ConnectionContext,
  ): Promise<DiscoverableSession[]> => {
    // Validate GPS coordinates
    validateInput(LatitudeSchema, latitude, 'latitude');
    validateInput(LongitudeSchema, longitude, 'longitude');
    if (radiusMeters !== undefined) {
      validateInput(RadiusMetersSchema, radiusMeters, 'radiusMeters');
    }
    return roomManager.findNearbySessions(latitude, longitude, radiusMeters || undefined, ctx.userId);
  },

  /**
   * Get sessions created by the authenticated user
   * Returns empty array if user is not authenticated
   */
  mySessions: async (_: unknown, __: unknown, ctx: ConnectionContext): Promise<DiscoverableSession[]> => {
    // ctx.userId is set by the auth middleware (middleware/auth.ts) only
    // after verifying the caller's JWT — it is never client-supplied.
    // Unauthenticated requests have no userId, so they get an empty list
    // rather than an auth error (this query is used for optional
    // "your sessions" UI, not gated behind a login wall).
    if (!ctx.userId) {
      return [];
    }

    const sessions = await roomManager.getUserSessions(ctx.userId);

    // Convert Session to DiscoverableSession format
    const distributedState = getDistributedState();
    return Promise.all(
      sessions.map(async (s) => {
        const participantCount = distributedState
          ? await distributedState.getSessionParticipantCount(s.id)
          : roomManager.getSessionUsersLocal(s.id).length;
        const isActive = await roomManager.isSessionActive(s.id);

        return {
          id: s.id,
          name: s.name,
          boardPath: s.boardPath,
          latitude: s.latitude || 0,
          longitude: s.longitude || 0,
          createdAt: s.createdAt,
          createdByUserId: s.createdByUserId,
          participantCount,
          distance: 0, // Not applicable for own sessions
          isActive,
          goal: s.goal || null,
          isPublic: s.isPublic,
          isPermanent: s.isPermanent,
          color: s.color || null,
        };
      }),
    );
  },

  /**
   * Get a session summary with stats, grade distribution, and participants.
   * Available for ended sessions or active sessions with ticks.
   */
  sessionSummary: async (_: unknown, { sessionId }: { sessionId: string }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    validateInput(SessionIdSchema, sessionId, 'sessionId');
    if (!(await canAccessResource('session', sessionId, ctx.userId))) {
      return null;
    }
    return generateSessionSummary(sessionId, ctx.userId ?? null);
  },

  /**
   * Get viewer-specific session data for Apple Health. This is narrower than
   * sessionSummary by design: Health workouts are personal records.
   */
  sessionHealthExport: async (
    _: unknown,
    { sessionId }: { sessionId: string },
    ctx: ConnectionContext,
  ): Promise<SessionHealthExport | null> => {
    requireAuthenticated(ctx);
    validateInput(SessionIdSchema, sessionId, 'sessionId');
    if (!ctx.userId) {
      throw new Error('Authentication required to perform this operation');
    }
    return generateSessionHealthExport(sessionId, ctx.userId);
  },

  /** Read the authorized board geometry without joining or consulting live presence. */
  sessionRestoreBoardPath: async (_: unknown, { sessionId }: { sessionId: string }, ctx: ConnectionContext) => {
    // The lifecycle status stays public for compatibility. The board belongs
    // to an authenticated restore operation and retains normal session access.
    requireAuthenticated(ctx);
    if (!ctx.userId) {
      return null;
    }
    validateInput(SessionIdSchema, sessionId, 'sessionId');
    if (!(await canAccessResource('session', sessionId, ctx.userId))) {
      return null;
    }
    const session = await roomManager.getSessionById(sessionId);
    if (!session?.boardPath) {
      return null;
    }
    const boardPath = await projectSessionBoardPath(session.boardPath, ctx.userId, { geometryOnly: true });
    const { config } = parseSessionBoardPath(boardPath);
    if (!config || !toBoardName(config.boardType)) {
      return null;
    }

    // A spray layout identifies one wall. Holding the session link alone does
    // not grant access to that wall, including when its path was a saved slug.
    if (
      config.boardType === 'spray' &&
      !(await sprayLayoutIsReadableWithCapability(config.boardType, config.layoutId, ctx.userId, undefined, db))
    ) {
      return null;
    }
    return boardPath;
  },

  /**
   * Presence-independent lifecycle check. Reads the durable session row so an
   * ended session reads as ended even with zero connected participants — unlike
   * `session`, which returns null whenever the live roster is empty and so can't
   * tell an ended session apart from a dormant-but-active one. Clients call this
   * on cold start to decide whether to restore or drop a persisted session id
   * (#2683). No auth: it exposes only existence + ended-state, and auth may not
   * be restored yet at cold start. Returns the bare SessionStatus enum; null
   * means no such session.
   *
   * Reads the primary: mobile checks this before every join, including the one
   * straight after createSession, and treats null as ended. A replica that has
   * not replayed the new row yet would end the session it just started.
   */
  sessionStatus: async (_: unknown, { sessionId }: { sessionId: string }): Promise<SessionStatus | null> => {
    validateInput(SessionIdSchema, sessionId, 'sessionId');
    const rows = await db
      .select({ status: sessions.status, endedAt: sessions.endedAt })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      return null;
    }
    // Ended-ness is the only durable signal. endedAt is ORed in as insurance
    // against a skewed row (endSession and the inactivity sweep set status and
    // endedAt together, so it can only diverge via manual edits). Everything
    // else — including 'inactive', which the legacy DB CHECK (backend
    // migration 0005) still permits but nothing writes — normalizes to
    // 'active': a dormant row is exactly the restore-safe case this query
    // exists to preserve (#2683).
    return row.status === 'ended' || row.endedAt != null ? 'ended' : 'active';
  },

  /**
   * What a session invite link points at, for the www invite page and the app's
   * join screen (#6004). No auth: the reader is someone who was sent a link and
   * may have neither an account nor the app. What it returns, and why each
   * field is safe to hand a stranger, is documented on
   * `resolveSessionInvitePreview`.
   *
   * Rate limited because it is public and does a five-table read plus a
   * presence lookup. 60 a minute is per caller for the app, but www renders the
   * invite page on the server, so every page view there shares the web
   * server's address and one bucket; the page treats a refusal as "could not
   * load" and still shows the store buttons.
   */
  sessionInvitePreview: async (
    _: unknown,
    { sessionId }: { sessionId: string },
    ctx: ConnectionContext,
  ): Promise<SessionInvitePreview> => {
    await applyRateLimit(ctx, 60, 'sessionInvitePreview');
    validateInput(SessionIdSchema, sessionId, 'sessionId');
    return resolveSessionInvitePreview(sessionId);
  },
};

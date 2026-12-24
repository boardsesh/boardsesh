import type { SessionInvitePreview } from '@boardsesh/shared-schema';
import { and, eq, isNull } from 'drizzle-orm';
import { parseBoardPath, parseNamedBoardPath } from '@boardsesh/board-config';
import * as dbSchema from '@boardsesh/db/schema';
import { roomManager } from '../../../services/room-manager';
import { db } from '../../../db/client';
import { sprayLayoutIsReadableWithCapability } from '../climbs/spray-read-access';
import { canAccessResource, visibleBoardIdentityUuids } from '../../../services/privacy';
import { projectSessionBoardPath, sessionVisibleUserIds } from '../../../services/board-session-privacy';

/**
 * The public face of a session invite link (#6004).
 *
 * The invite page on www and the app's join screen both need to say whose
 * session a link points at and where it is, for someone who may have no
 * account and no app. `session` cannot answer that: it returns null whenever
 * the live roster is empty, so an invite opened while the host's phone is
 * asleep reads as "not found" for a session that is still running, and it
 * knows nothing about the gym.
 *
 * An anonymous visitor gets the lifecycle state and public host, board and
 * gym metadata only when their current privacy policies permit it.
 * An invite-only URL never grants host approval; a denied resource returns
 * the same metadata-free shape as an unknown session. Host identity and gym
 * location use the current account and resource privacy policies too.
 *
 * The answer always uses anonymous scope, including for authenticated callers,
 * so the SSR invite page never caches information specific to a signed-in user.
 * Members needing additional details use the authenticated `session` query.
 */

const { boardSessions, userBoards, gyms, users, userProfiles } = dbSchema;

/** The state alone: what an ended or missing session returns. */
function stateOnly(sessionId: string, state: 'ended' | 'not_found'): SessionInvitePreview {
  return { sessionId, state, isPermanent: false, hostName: null, boardName: null, boardPath: null, gymName: null };
}

/**
 * Something@something, with no spaces: the shape of an address, not of a handle
 * like "@alex". No dot is asked for after the @, so `user@localhost` is caught
 * too; a real name lost to this rule falls through to the next candidate.
 */
const EMAIL_SHAPED = /^\S+@\S+$/;

/**
 * A name fit to show a stranger, or null.
 *
 * `users.name` is whatever the sign-up flow stored, and an OAuth or legacy
 * account can carry the email address there. An address is exactly what this
 * query must never return, so a candidate shaped like one is skipped.
 */
function publicDisplayName(...candidates: Array<string | null>): string | null {
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed && !EMAIL_SHAPED.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

export async function resolveSessionInvitePreview(sessionId: string): Promise<SessionInvitePreview> {
  if (!(await canAccessResource('session', sessionId, null))) {
    return stateOnly(sessionId, 'not_found');
  }

  // Use the primary throughout. An invite can be opened immediately after creation or ending.
  const rows = await db
    .select({
      createdByUserId: boardSessions.createdByUserId,
      status: boardSessions.status,
      isPermanent: boardSessions.isPermanent,
      endedAt: boardSessions.endedAt,
      origin: boardSessions.origin,
      boardPath: boardSessions.boardPath,
      profileDisplayName: userProfiles.displayName,
      accountName: users.name,
      boardName: userBoards.name,
      boardUuid: userBoards.uuid,
      boardType: userBoards.boardType,
      boardLayoutId: userBoards.layoutId,
      gymName: gyms.name,
      gymIsPublic: gyms.isPublic,
      gymDeletedAt: gyms.deletedAt,
    })
    .from(boardSessions)
    .leftJoin(users, eq(users.id, boardSessions.createdByUserId))
    .leftJoin(userProfiles, eq(userProfiles.userId, boardSessions.createdByUserId))
    .leftJoin(userBoards, eq(userBoards.id, boardSessions.boardId))
    .leftJoin(gyms, eq(gyms.id, userBoards.gymId))
    .where(eq(boardSessions.id, sessionId))
    .limit(1);

  const row = rows[0];
  // An inferred session is rebuilt from one climber's tick timing; nobody
  // started it and there is no wall to join, so its id must not resolve here.
  // The null board path is the same fact seen from the column (a CHECK ties the
  // two together) and guards a row that slipped past it.
  if (!row || row.origin !== 'explicit' || row.boardPath === null) {
    return stateOnly(sessionId, 'not_found');
  }

  // Same durable ended test as `sessionStatus`: status, with endedAt ORed in
  // against a skewed row.
  if (row.status === 'ended' || row.endedAt != null) {
    return stateOnly(sessionId, 'ended');
  }

  // Presence decides live against dormant, and nothing else: only the count is
  // read, the roster itself never leaves this function.
  const connectedUsers = await roomManager.getSessionUsers(sessionId);
  const state = connectedUsers.length > 0 ? 'live' : 'dormant';

  // The current path can point to a different board than the one attached
  // at creation. Check both, including named paths projected to geometry.
  const projectedPath = await projectSessionBoardPath(row.boardPath, null);
  const named = parseNamedBoardPath(projectedPath);
  let pathBoard: { boardName: string; layoutId: number } | null = parseBoardPath(projectedPath);
  if (named) {
    const [board] = await db
      .select({ boardName: userBoards.boardType, layoutId: userBoards.layoutId })
      .from(userBoards)
      .where(and(eq(userBoards.slug, named.slug), isNull(userBoards.deletedAt)))
      .limit(1);
    pathBoard = board ?? null;
  }
  const wallIsHidden =
    !(await sprayLayoutIsReadableWithCapability(row.boardType, row.boardLayoutId, null, undefined, db)) ||
    !pathBoard ||
    !(await sprayLayoutIsReadableWithCapability(pathBoard.boardName, pathBoard.layoutId, null, undefined, db));

  // A session link does not grant access to its board's identity. Use the
  // current audience policy, including overrides of the legacy public flags.
  const boardIsOpenToAnyone =
    !wallIsHidden &&
    row.boardUuid !== null &&
    (await visibleBoardIdentityUuids([row.boardUuid], null)).has(row.boardUuid);

  // Public gyms already publish their place, including when a board there
  // hides its own location. This is the same fallback as live-session cards.
  const gymIsOpenToAnyone =
    boardIsOpenToAnyone && row.gymName !== null && row.gymIsPublic === true && row.gymDeletedAt === null;

  const hostIdentityIsPublic =
    row.createdByUserId !== null &&
    (await sessionVisibleUserIds([row.createdByUserId], null, sessionId)).has(row.createdByUserId);
  const boardPath = wallIsHidden ? null : projectedPath || null;

  return {
    sessionId,
    state,
    isPermanent: row.isPermanent,
    hostName: hostIdentityIsPublic ? publicDisplayName(row.profileDisplayName, row.accountName) : null,
    boardName: boardIsOpenToAnyone ? row.boardName : null,
    // Hidden named boards become geometry; spray walls still need read access.
    boardPath,
    gymName: gymIsOpenToAnyone ? row.gymName : null,
  };
}

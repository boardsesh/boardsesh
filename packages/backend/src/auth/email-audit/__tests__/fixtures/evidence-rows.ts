import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import type { ExcludedKind, OwnKind } from './audit-shaped-groups';

/** That many days after 15 January 2026, as Postgres writes it. */
export function at(dayOffset: number): string {
  return new Date(Date.UTC(2026, 0, 15) + dayOffset * 86400000).toISOString().replace('T', ' ').slice(0, 19);
}

/** A row that is this user's own data. */
export async function insertOwn(writer: postgres.Sql, kind: OwnKind, userId: string, otherUserId: string) {
  if (kind === 'tick') {
    await writer`INSERT INTO boardsesh_ticks (user_id, climbed_at) VALUES (${userId}, ${at(200)})`;
  }
  if (kind === 'playlist') {
    await writer`INSERT INTO playlists (owner_id) VALUES (${userId})`;
  }
  if (kind === 'follow-given') {
    await writer`INSERT INTO user_follows (follower_id, following_id) VALUES (${userId}, ${otherUserId})`;
  }
  if (kind === 'gym-owner') {
    await writer`INSERT INTO gyms (owner_id) VALUES (${userId})`;
  }
  if (kind === 'activity') {
    await writer`INSERT INTO user_activity_days (user_id, day) VALUES (${userId}, '2026-10-01')`;
  }
  if (kind === 'climb-event') {
    await writer`INSERT INTO board_climb_events (user_id, created_at) VALUES (${userId}, '2025-06-01'), (${userId}, '2026-06-01')`;
  }
  if (kind === 'archive-note') {
    await writer`INSERT INTO archive.legacy_notes (author_id) VALUES (${userId})`;
  }
  if (kind === 'feed-actor') {
    await writer`INSERT INTO feed_items (recipient_id, actor_id) VALUES (${otherUserId}, ${userId})`;
  }
  if (kind === 'role-granter') {
    await writer`INSERT INTO community_roles (user_id, role, granted_by) VALUES (${otherUserId}, 'tester', ${userId})`;
  }
  if (kind === 'grant-accepted') {
    await writer`INSERT INTO resource_grants (kind, resource_id, user_id, status, invited_by)
      VALUES ('board', ${`r${randomUUID()}`}, ${userId}, 'approved', ${otherUserId})`;
  }
}

/** A row about this user that isn't their own data. `secret` marks what must never be printed. */
export async function insertExcluded(
  writer: postgres.Sql,
  kind: ExcludedKind,
  userId: string,
  otherUserId: string,
  secret: string,
) {
  if (kind === 'feed-recipient') {
    await writer`INSERT INTO feed_items (recipient_id, actor_id) VALUES (${userId}, ${otherUserId})`;
  }
  if (kind === 'notification-recipient') {
    await writer`INSERT INTO notifications (recipient_id, actor_id) VALUES (${userId}, ${otherUserId})`;
  }
  if (kind === 'followed') {
    await writer`INSERT INTO user_follows (follower_id, following_id) VALUES (${otherUserId}, ${userId})`;
  }
  if (kind === 'web-session') {
    await writer`INSERT INTO sessions ("sessionToken", "userId", expires) VALUES (${`${secret}-s${randomUUID()}`}, ${userId}, '2099-01-01')`;
  }
  if (kind === 'follow-request-received') {
    await writer`INSERT INTO user_follow_requests (requester_id, recipient_id) VALUES (${otherUserId}, ${userId})`;
  }
  if (kind === 'blocked') {
    await writer`INSERT INTO user_blocks (blocker_id, blocked_id) VALUES (${otherUserId}, ${userId})`;
  }
  if (kind === 'reported') {
    await writer`INSERT INTO climber_reports (climber_id, reporter_id) VALUES (${userId}, ${otherUserId})`;
    await writer`INSERT INTO comment_reports (author_id, reporter_id) VALUES (${userId}, ${otherUserId})`;
    await writer`INSERT INTO hosted_beta_videos (for_user_id) VALUES (${userId})`;
  }
  if (kind === 'role-granted') {
    await writer`INSERT INTO community_roles (user_id, role, granted_by) VALUES (${userId}, 'admin', ${otherUserId})`;
  }
  if (kind === 'pending-invite') {
    await writer`INSERT INTO resource_grants (kind, resource_id, user_id, status, invited_by)
      VALUES ('board', ${`r${randomUUID()}`}, ${userId}, 'pending', ${otherUserId})`;
  }
  if (kind === 'staged-token') {
    await writer`INSERT INTO auth_password_recovery_tokens (token_hash, user_id, expires_at)
      VALUES (${`${secret}-r${randomUUID()}`}, ${userId}, '2099-01-01T00:00:00Z')`;
  }
}

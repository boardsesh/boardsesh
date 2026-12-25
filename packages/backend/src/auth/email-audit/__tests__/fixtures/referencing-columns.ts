import type { ReferencingColumnRole } from '../../evidence';
import type { ReferencingColumn } from '../../own-data-rules';

/** One column of every kind the own-data rules tell apart, and one they do not name. */
export const COLUMNS: ReferencingColumn[] = [
  { schema: 'public', table: 'boardsesh_ticks', column: 'user_id', indexed: true },
  { schema: 'public', table: 'playlists', column: 'owner_id', indexed: false },
  { schema: 'public', table: 'user_follows', column: 'follower_id', indexed: true },
  { schema: 'public', table: 'user_follows', column: 'following_id', indexed: true },
  { schema: 'public', table: 'feed_items', column: 'actor_id', indexed: false },
  { schema: 'public', table: 'feed_items', column: 'recipient_id', indexed: true },
  { schema: 'public', table: 'notifications', column: 'recipient_id', indexed: true },
  { schema: 'public', table: 'user_climb_percentiles', column: 'user_id', indexed: true },
  { schema: 'public', table: 'user_profiles', column: 'user_id', indexed: true },
  { schema: 'public', table: 'auth_password_recovery_tokens', column: 'user_id', indexed: false },
  { schema: 'public', table: 'oauth_grants', column: 'user_id', indexed: false },
  { schema: 'public', table: 'user_follow_requests', column: 'recipient_id', indexed: true },
  { schema: 'public', table: 'user_follow_requests', column: 'requester_id', indexed: false },
  { schema: 'public', table: 'user_blocks', column: 'blocker_id', indexed: true },
  { schema: 'public', table: 'user_blocks', column: 'blocked_id', indexed: true },
  { schema: 'public', table: 'climber_reports', column: 'climber_id', indexed: true },
  { schema: 'public', table: 'climber_reports', column: 'reporter_id', indexed: true },
  { schema: 'public', table: 'climber_reports', column: 'resolved_by', indexed: false },
  { schema: 'public', table: 'community_roles', column: 'user_id', indexed: false },
  { schema: 'public', table: 'community_roles', column: 'granted_by', indexed: false },
  { schema: 'public', table: 'resource_grants', column: 'user_id', indexed: true },
];

/** What the own-data rules have to make of each of them. */
export const COLUMN_ROLES: Readonly<Record<string, ReferencingColumnRole>> = {
  'boardsesh_ticks.user_id': 'own-data',
  'playlists.owner_id': 'own-data',
  'user_follows.follower_id': 'own-data',
  'user_follows.following_id': 'caused-by-others',
  'feed_items.actor_id': 'own-data',
  'feed_items.recipient_id': 'caused-by-others',
  'notifications.recipient_id': 'caused-by-others',
  'user_climb_percentiles.user_id': 'derived',
  'user_profiles.user_id': 'housekeeping',
  'auth_password_recovery_tokens.user_id': 'housekeeping',
  'oauth_grants.user_id': 'housekeeping',
  'user_follow_requests.recipient_id': 'caused-by-others',
  'user_follow_requests.requester_id': 'own-data',
  'user_blocks.blocker_id': 'own-data',
  'user_blocks.blocked_id': 'caused-by-others',
  'climber_reports.climber_id': 'caused-by-others',
  'climber_reports.reporter_id': 'own-data',
  'climber_reports.resolved_by': 'own-data',
  'community_roles.user_id': 'caused-by-others',
  'community_roles.granted_by': 'own-data',
  'resource_grants.user_id': 'own-data',
};

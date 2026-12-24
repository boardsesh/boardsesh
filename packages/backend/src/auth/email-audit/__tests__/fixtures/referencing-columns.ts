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
  { schema: 'public', table: 'community_roles', column: 'user_id', indexed: false },
  { schema: 'public', table: 'community_roles', column: 'granted_by', indexed: false },
  { schema: 'public', table: 'resource_grants', column: 'user_id', indexed: true },
];

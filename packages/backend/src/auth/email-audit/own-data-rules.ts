/**
 * Which columns that point at a user hold that person's own data. `evidence.ts`
 * applies the rules; a table named in none of them counts as own data.
 */

export interface ReferencingColumn {
  readonly schema: string;
  readonly table: string;
  readonly column: string;
  readonly indexed: boolean;
}

export interface OwnDataRules {
  /** Identity housekeeping: profile, credentials, provider links, tokens, sessions, devices. */
  readonly housekeepingTables: readonly string[];
  readonly housekeepingTablePrefixes: readonly string[];
  /** Computed for every user, so a row says nothing about use of the account. */
  readonly derivedTables: readonly string[];
  /** Columns whose every row another person caused: things received rather than done. */
  readonly causedByOthers: readonly { readonly table: string; readonly column: string }[];
  /**
   * Rows of an otherwise own-data column that another person caused, split out
   * by a fixed SQL condition and counted under `<schema.table.column>:<label>`.
   */
  readonly causedByOthersRows: readonly CausedByOthersRowRule[];
}

export interface CausedByOthersRowRule {
  readonly table: string;
  readonly column: string;
  readonly label: string;
  /** Code constant over the referencing table's own columns. Never user input. */
  readonly condition: string;
}

/**
 * Owner decision of 2026-11-11: "real data" means OWN data. That is the plan's
 * rule (any row referencing users, minus identity housekeeping) minus
 * `user_climb_percentiles` and minus rows other people caused. It is the
 * audit's q2 "own_data" definition plus received-row exclusions q2 did not
 * have: follow requests received, blocks received, reports about them, community
 * roles granted, videos of them that wait for their yes, and pending invites from
 * someone else. Analytics activity days stay own data.
 */
export const OWN_DATA_RULES: OwnDataRules = Object.freeze({
  housekeepingTables: Object.freeze([
    'users',
    'user_profiles',
    'user_credentials',
    'accounts',
    'mobile_refresh_tokens',
    'sessions',
    'notification_devices',
    'activity_push_tokens',
    'notification_deliveries',
    'request_notification_push_budgets',
    'climb_video_comment_pushes',
    'user_analytics_consent_events',
  ]),
  housekeepingTablePrefixes: Object.freeze(['auth_', 'oauth_']),
  derivedTables: Object.freeze(['user_climb_percentiles']),
  causedByOthers: Object.freeze([
    Object.freeze({ table: 'feed_items', column: 'recipient_id' }),
    Object.freeze({ table: 'notifications', column: 'recipient_id' }),
    Object.freeze({ table: 'user_follows', column: 'following_id' }),
    Object.freeze({ table: 'user_follow_requests', column: 'recipient_id' }),
    Object.freeze({ table: 'user_blocks', column: 'blocked_id' }),
    Object.freeze({ table: 'climber_reports', column: 'climber_id' }),
    Object.freeze({ table: 'comment_reports', column: 'author_id' }),
    // Somebody filmed them and asks for their yes. Who filmed it (`filmed_by_id`) did that themselves.
    Object.freeze({ table: 'hosted_beta_videos', column: 'for_user_id' }),
    // An admin grants the role; the grantor's `granted_by` stays own data.
    Object.freeze({ table: 'community_roles', column: 'user_id' }),
  ]),
  causedByOthersRows: Object.freeze([
    Object.freeze({
      table: 'resource_grants',
      column: 'user_id',
      label: 'pending-invite',
      condition: "status = 'pending' AND invited_by IS NOT NULL AND invited_by <> user_id",
    }),
  ]),
});

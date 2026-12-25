/** Partner, referral and contribution points state is served through backend APIs, never directly by the web database role. */
export const BACKEND_ONLY_PARTNER_TABLES: readonly string[] = Object.freeze([
  'referral_accounts',
  'referral_names',
  'referral_deals',
  'referrals',
  'referral_bonuses',
  'referral_reviews',
  'referral_progress',
  'referral_alerts',
  'partner_developer_emails',
  'partner_developer_email_sends',
  'partner_connection_notices',
  'gym_mcp_write_receipts',
  'partner_app_cap_audit',
  'partner_developer_bans',
  'partner_app_registrations',
  'partner_app_suspension_audit',
  'partner_developer_email_vouches',
  'app_workouts',
  'app_workout_requests',
  'oauth_client_webhooks',
  'partner_webhook_outbox',
  'webhook_deliveries',
  'partner_webhook_feed_state',
  'partner_webhook_debounce',
  'partner_webhook_endpoint_state',
  // Contribution points (#8409): one backend worker writes them, the API reads them.
  'contribution_points',
  'contribution_totals',
  'contribution_tick_facts',
  'contribution_send_blockers',
  'contribution_dirty',
  'contribution_state',
  'contribution_overrides',
  'contribution_override_events',
]);
/** Proof records and outstanding request hashes stay on the backend after
 * the web fence is applied. Neither should be granted to the browser LOGIN. */
export const BACKEND_ONLY_AUTH_TABLES: readonly string[] = Object.freeze([
  ...BACKEND_ONLY_PARTNER_TABLES,
  'account_email_proofs',
  'account_email_requests',
]);
/** Identity tables outside the `auth_`/`oauth_` prefixes. The web role may read them, never write. */
export const NAMED_IDENTITY_TABLES: readonly string[] = Object.freeze([
  'users',
  'accounts',
  'sessions',
  'verificationTokens',
  'user_credentials',
  'mobile_refresh_tokens',
  'integration_credentials',
  // Encrypted board passwords and refresh tokens. Written by the backend's
  // board-credential service and the sync workers; the web only reads it.
  'aurora_credentials',
  // Which board account a Boardsesh user is. Written by the backend and the
  // sync workers; the web only reads it (sitemap, profile).
  'user_board_mappings',
  // Once-off MoonBoard import requests. Written by the backend and the import
  // worker; the web never touches it. Its completion trigger deletes a row of
  // aurora_credentials as the trigger's owner, so a web write here would reach
  // a table the web may only read.
  'moonboard_import_jobs',
  ...BACKEND_ONLY_AUTH_TABLES,
]);
export function protectedIdentityTable(name: string): boolean {
  return /^(auth_|oauth_)/.test(name) || NAMED_IDENTITY_TABLES.includes(name);
}
/**
 * Tables declared under `packages/db/src/schema/auth/` that the web role may
 * still write, each with the reason. Every other table there must be an
 * identity table above: the fence grants web CRUD on anything that is not, so
 * a new auth table missing from both lists fails `catalog.test.ts`.
 */
export const WEB_WRITABLE_AUTH_SCHEMA_TABLES: Readonly<Record<string, string>> = Object.freeze({
  user_profiles:
    'Display name, avatar and privacy, not a credential. Web sign-in inserts the row (auth-options.ts) and registration creates it.',
});

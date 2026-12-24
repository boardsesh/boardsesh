import type { WorkerTableGrant } from './job-queue-schema';

/**
 * Accepted integration snapshots and the current connection are read by
 * integration-export and strava-revocation. Only delivery/token bookkeeping
 * is writable: linking, snapshot creation and row deletion stay with the
 * backend. Revocation clears consent and exported data, then rotates the
 * connection fence.
 */
export const INTEGRATION_DELIVERY_GRANTS: readonly WorkerTableGrant[] = [
  { table: 'integration_credentials', privileges: ['SELECT'] },
  {
    table: 'integration_credentials',
    privileges: ['UPDATE'],
    columns: [
      'encrypted_access_token',
      'encrypted_refresh_token',
      'token_expires_at',
      'status',
      'last_error',
      'last_sync_at',
      'updated_at',
      'external_account_id',
      'external_account_name',
      'scopes',
      'connection_generation',
      'auto_sync_enabled',
      'auto_sync_enabled_at',
    ],
  },
  { table: 'integration_exports', privileges: ['SELECT'] },
  {
    table: 'integration_exports',
    privileges: ['UPDATE'],
    columns: [
      'status',
      'error',
      'updated_at',
      'dispatched_at',
      'attempt_count',
      'job_run_id',
      'external_activity_id',
      'external_account_id',
      'snapshot',
      'synced_at',
    ],
  },
  // Reauthorize access and automatic sharing against current state. No
  // session names, notes, coordinates or other participants' summaries.
  {
    table: 'board_sessions',
    privileges: ['SELECT'],
    columns: ['id', 'created_by_user_id', 'origin', 'status', 'timezone', 'is_public', 'ended_at'],
  },
  { table: 'boardsesh_ticks', privileges: ['SELECT'], columns: ['uuid', 'user_id', 'session_id'] },
  {
    table: 'resource_privacy',
    privileges: ['SELECT'],
    columns: [
      'kind',
      'resource_id',
      'audience',
      'location_audience',
      'inherit_followers',
      'listed_to_followers',
      'revision',
    ],
  },
  { table: 'resource_grants', privileges: ['SELECT'], columns: ['kind', 'resource_id', 'user_id', 'status'] },
  { table: 'board_session_participants', privileges: ['SELECT'], columns: ['session_id', 'user_id'] },
  { table: 'user_follows', privileges: ['SELECT'], columns: ['id', 'follower_id', 'following_id'] },
  // A host's session closes to a climber either of them blocks (docs/product/blocking.md).
  { table: 'user_blocks', privileges: ['SELECT'], columns: ['blocker_id', 'blocked_id'] },
];

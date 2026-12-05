import {
  pgTable,
  bigint,
  bigserial,
  integer,
  jsonb,
  text,
  timestamp,
  uuid,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

// Record of a session exported to an external platform (one row per
// provider/user/session). The unique index is the permanent dedupe key.
// Queued work preserves an immutable personal snapshot and destination.
// Only definite pre-create failures/rejections can retry. Interrupted remote
// creates and legacy pending rows require reconciliation, never stale takeover.
// Disconnect/revoke erases the snapshot and external IDs. Retained outcome/run
// markers prevent duplicate activities; an in-flight response cannot restore
// erased data. Only a never-dispatched cancellation can accept a fresh snapshot
// when the user explicitly shares again after reconnecting.
//
// session_id has no FK because it can point at board_sessions.id ('party')
// or inferred_sessions.id ('inferred' — not exported yet, reserved for when
// solo sessions sync too). HealthKit dedupe still lives on the sessions
// tables' health_kit_workout_id columns; a future migration can backfill
// those into rows here (provider 'healthkit') and drop the columns.
export const integrationExports = pgTable(
  'integration_exports',
  {
    id: bigserial({ mode: 'bigint' }).primaryKey().notNull(),
    provider: text('provider').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sessionType: text('session_type').notNull(), // 'party' | 'inferred'
    sessionId: text('session_id').notNull(),
    externalActivityId: text('external_activity_id'),
    // No default on purpose: a write that forgets to set status must fail
    // loudly rather than silently masquerade as a successful export.
    status: text('status').notNull(), // queued | uploading | success | error | uncertain | cancelled; pending is legacy
    error: text('error'),
    syncedAt: timestamp('synced_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
    // Internal connection identity fences queued work and late responses.
    credentialId: bigint('credential_id', { mode: 'bigint' }),
    connectionGeneration: uuid('connection_generation'),
    externalAccountId: text('external_account_id'),
    trigger: text('trigger').default('manual').notNull(),
    snapshot: jsonb('snapshot').$type<{
      activity: { name: string; description: string; startDateLocal: string; elapsedSeconds: number };
      summary: unknown;
    }>(),
    jobRunId: uuid('job_run_id'),
    attemptCount: integer('attempt_count').default(0).notNull(),
    // Written before issuing a remote create. An interrupted attempt is uncertain,
    // never reclaimed as though a local claim proves the remote activity is absent.
    dispatchedAt: timestamp('dispatched_at'),
  },
  (table) => ({
    uniqueExport: uniqueIndex('unique_integration_export').on(
      table.provider,
      table.userId,
      table.sessionType,
      table.sessionId,
    ),
    userProviderIdx: index('integration_exports_user_provider_idx').on(table.userId, table.provider),
    sessionIdx: index('integration_exports_session_idx').on(table.sessionId),
  }),
);

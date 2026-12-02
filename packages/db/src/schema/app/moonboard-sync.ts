import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

export const MOONBOARD_IMPORT_STATUSES = [
  'pending',
  'running',
  'retryable',
  'needs-attention',
  'cancelled',
  'complete',
] as const;

/** Explicit migration requests only. Completion survives unlink/relink. */
export const moonboardImportJobs = pgTable(
  'moonboard_import_jobs',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    credentialVersion: text('credential_version').notNull(),
    // No default: linking an account alone must never authorize an import.
    requestId: text('request_id').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
    status: text('status', { enum: MOONBOARD_IMPORT_STATUSES }).notNull().default('pending'),
    owner: text('owner'),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    retryAt: timestamp('retry_at', { withTimezone: true }),
    lastError: text('last_error'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.accountId] }),
    index('moonboard_jobs_pending_idx').on(table.status, table.retryAt),
    check(
      'moonboard_import_jobs_status_check',
      sql`${table.status} IN ('pending', 'running', 'retryable', 'needs-attention', 'cancelled', 'complete')`,
    ),
    check('moonboard_import_jobs_attempts_check', sql`${table.attempts} >= 0`),
  ],
);

/** No tick FK: a source receipt must survive a local tick edit or deletion. */
export const moonboardLogbookEntries = pgTable(
  'moonboard_logbook_entries',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    entryId: text('entry_id').notNull(),
    tickUuid: text('tick_uuid').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.accountId, table.entryId] }),
    index('moonboard_entries_tick_idx').on(table.tickUuid),
  ],
);

export type MoonBoardImportJob = typeof moonboardImportJobs.$inferSelect;
export type MoonBoardLogbookEntry = typeof moonboardLogbookEntries.$inferSelect;

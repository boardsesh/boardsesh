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

/**
 * One row per MoonBoard list the import turned into a playlist. No playlist FK:
 * the receipt outlives a playlist the climber deletes, so a later run never
 * brings it back. The favourites list has no row; its items become favourites.
 */
export const moonboardListReceipts = pgTable(
  'moonboard_list_receipts',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    listId: text('list_id').notNull(),
    playlistUuid: text('playlist_uuid').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.accountId, table.listId] })],
);

/**
 * One row per MoonBoard list item the import matched to a climb, whether it
 * added a favourite or playlist climb or found one already there. No FK to
 * either: a heart or playlist climb the climber removes stays removed.
 * Unmatched items get no row, so a later run can still match them.
 */
export const moonboardListItemReceipts = pgTable(
  'moonboard_list_item_receipts',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    listItemId: text('list_item_id').notNull(),
    listId: text('list_id').notNull(),
    climbUuid: text('climb_uuid').notNull(),
    angle: integer('angle').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.accountId, table.listItemId] })],
);

export type MoonBoardImportJob = typeof moonboardImportJobs.$inferSelect;
export type MoonBoardLogbookEntry = typeof moonboardLogbookEntries.$inferSelect;
export type MoonBoardListReceipt = typeof moonboardListReceipts.$inferSelect;
export type MoonBoardListItemReceipt = typeof moonboardListItemReceipts.$inferSelect;

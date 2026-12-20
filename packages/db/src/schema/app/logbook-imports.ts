import { pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

/**
 * Per climber and board brand: what the "Bring your logbook" onboarding has
 * already done with that brand's import (docs/product/logbook-import-onboarding.md).
 *
 * - `arrival_notified_at` is set once, by the arrival sweep, in the same
 *   transaction as the "Your {Brand} logbook is in" push. A row with it set is
 *   never pushed again, so a relink, a second sync or a second import of the
 *   same brand stays quiet.
 * - `arrival_seen_at` is set when the climber closes the arrival replay; the
 *   Home card stops offering it from then on.
 * - `first_imported_at` is when the brand's first imported (non-native) tick
 *   landed in Boardsesh. Written once, where unset, and never moved
 *   (`recordFirstImportedTick` in queries/ticks/first-imported-tick.ts): a sync
 *   that rewrites an imported row's `aurora_synced_at` cannot re-date the arrival.
 *
 * `board_type` is checked in code against the brands Boardsesh imports from,
 * not with a CHECK constraint (drizzle-kit does not diff those reliably).
 * A row exists only once one of the marks is written.
 */
export const userLogbookImports = pgTable(
  'user_logbook_imports',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    boardType: text('board_type').notNull(),
    arrivalNotifiedAt: timestamp('arrival_notified_at', { withTimezone: true }),
    arrivalSeenAt: timestamp('arrival_seen_at', { withTimezone: true }),
    firstImportedAt: timestamp('first_imported_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.boardType] })],
);

export type UserLogbookImport = typeof userLogbookImports.$inferSelect;

/**
 * The "Bring your logbook" offer, one row per climber once the app reports it
 * (recordLogbookImportOffer). `shown_at` is set by the first SHOWN and never
 * moves: the offer is never made again. `outcome` is the climber's last answer.
 *
 * Its own table, not columns on `user_profiles`: that table's shape is pinned
 * by the credential writer's reviewed closure (credential-writer-acl.ts).
 */
export const userLogbookImportOffers = pgTable('user_logbook_import_offers', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  shownAt: timestamp('shown_at', { withTimezone: true }),
  outcome: text('outcome').$type<'started' | 'declined'>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

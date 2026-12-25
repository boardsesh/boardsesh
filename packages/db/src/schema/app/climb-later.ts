import { bigserial, boolean, index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

/**
 * Climb later (#6002): climbs a climber put aside to come back to. One row per
 * climb uuid, as the client sent it: a duplicate's uuid is folded into its
 * canonical climb on read, never on write, so the row a phone holds is always the
 * row a tombstone names. The angle and mirror are where they saw the climb, not
 * part of its identity.
 *
 * A row stays when the climber sends the climb. Whether it is still on the list
 * is worked out on read (see docs/product/climb-later.md), so deleting the send
 * brings it back.
 *
 * Migration 0397 adds two triggers drizzle cannot express: `set_updated_at` for
 * the phones' sync cursor, and `log_deletion_user_climb_later`, which writes a
 * `board_type:climb_uuid` tombstone to `sync_deletions`.
 */
export const userClimbLater = pgTable(
  'user_climb_later',
  {
    id: bigserial({ mode: 'bigint' }).primaryKey().notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    boardType: text('board_type').notNull(),
    climbUuid: text('climb_uuid').notNull(),
    angle: integer('angle'),
    isMirror: boolean('is_mirror').default(false).notNull(),
    // When the climber tapped save, by their phone, never later than the server's
    // now. Milliseconds, the precision clients read and send: a remove or a clear
    // names a save by this value, which has to match its own row.
    savedAt: timestamp('saved_at', { precision: 3 }).defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    uniqueClimb: uniqueIndex('user_climb_later_user_climb_unique').on(table.userId, table.boardType, table.climbUuid),
    // Deleting a climb deletes its saves, whoever made them.
    climbIdx: index('user_climb_later_climb_idx').on(table.boardType, table.climbUuid),
    syncCursorIdx: index('user_climb_later_sync_cursor_idx').on(table.userId, table.updatedAt, table.id),
  }),
);

export type UserClimbLater = typeof userClimbLater.$inferSelect;
export type NewUserClimbLater = typeof userClimbLater.$inferInsert;

import { boolean, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

// Private clips only. Never store upload or playback grants here. A null owner
// is a durable deletion request, including when account erasure clears the FK.
export const hostedBetaVideos = pgTable(
  'hosted_beta_videos',
  {
    id: uuid('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    boardName: text('board_name').notNull(),
    climbUuid: text('climb_uuid').notNull(),
    angle: integer('angle').notNull(),
    isMirror: boolean('is_mirror').notNull(),
    bytes: integer('bytes').notNull(),
    status: text('status', { enum: ['UPLOADING', 'PROCESSING', 'READY', 'FAILED'] }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    cleanupAfter: timestamp('cleanup_after', { withTimezone: true }),
  },
  (table) => [
    index('hosted_beta_videos_owner_idx').on(table.userId, table.boardName, table.climbUuid),
    index('hosted_beta_videos_cleanup_idx').on(table.cleanupAfter),
  ],
);

export type HostedBetaRow = typeof hostedBetaVideos.$inferSelect;

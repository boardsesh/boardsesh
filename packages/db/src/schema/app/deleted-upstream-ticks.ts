import { pgEnum, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

export const upstreamTickSourceEnum = pgEnum('upstream_tick_source', ['aurora', 'kilter']);
export type UpstreamTickSource = (typeof upstreamTickSourceEnum.enumValues)[number];

/**
 * Upstream logs explicitly deleted by this climber in Boardsesh. A sync can
 * replay the same log long after its local tick and offline deletion marker
 * are gone. Keep just its source identity until the climber unlinks the board.
 * Both providers use a single ID namespace across ascents and attempts.
 */
export const userDeletedUpstreamTicks = pgTable(
  'user_deleted_upstream_ticks',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    boardType: text('board_type').notNull(),
    upstreamSource: upstreamTickSourceEnum('upstream_source').notNull(),
    upstreamId: text('upstream_id').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.userId, table.boardType, table.upstreamSource, table.upstreamId],
      name: 'user_deleted_upstream_ticks_pk',
    }),
  ],
);

import { sql } from 'drizzle-orm';
import { check, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

/**
 * The level a climber picked for a board (#8255), in difficulty ids. Only read when
 * they have no trusted send on that board: see docs/data/board-level.md. A board is
 * board type + layout, so one pick covers every size, hold set and angle.
 */
export const userBoardLevels = pgTable(
  'user_board_levels',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    boardType: text('board_type').notNull(),
    layoutId: integer('layout_id').notNull(),
    minDifficultyId: integer('min_difficulty_id').notNull(),
    maxDifficultyId: integer('max_difficulty_id').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.boardType, table.layoutId] }),
    bandOrder: check('user_board_levels_band_order', sql`${table.minDifficultyId} <= ${table.maxDifficultyId}`),
  }),
);

import { integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

/**
 * Which climber agreed to which version of the rules for videos, and when. One
 * row per version and never changed, so it also says what they agreed to before.
 */
export const climbVideoRulesAcceptances = pgTable(
  'climb_video_rules_acceptances',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.version] })],
);

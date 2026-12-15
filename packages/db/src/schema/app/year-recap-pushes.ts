import { integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

/**
 * The once-per-year mark of the "Your {year} on the wall is ready" push
 * (docs/product/year-recap-push.md): one row per climber and recap year.
 *
 * The sweep inserts it in the same transaction as the notification row, its
 * deliveries and their push jobs, and only where no row exists. The primary
 * key makes that insert the claim: two sweeps running at once, a retried job or
 * a redeploy mid-run cannot both write it, so a climber gets at most one push
 * per year. A failed enqueue rolls the claim back with everything else.
 *
 * It stores no counts: the push copy is counted again when it is sent.
 */
export const userYearRecapPushes = pgTable(
  'user_year_recap_pushes',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recapYear: integer('recap_year').notNull(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.recapYear] })],
);

export type UserYearRecapPush = typeof userYearRecapPushes.$inferSelect;

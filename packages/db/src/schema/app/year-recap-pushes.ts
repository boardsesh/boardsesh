import { sql } from 'drizzle-orm';
import { index, integer, pgTable, primaryKey, smallint, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

/**
 * The "Your {year} on the wall is ready" push, per climber and recap year
 * (docs/product/year-recap-push.md): what the last check of their year found,
 * and the once-per-year claim.
 *
 * The sweep writes a row the first time it reads a climber with a live phone
 * for the year: `sends` (null when the year held fewer ticks than the bar, so it
 * was not counted) and `send_hour_utc`, the UTC hour they usually log at, read
 * from the same count. A row under the bar is read again at most once a day,
 * and only after the climber's logbook changed, so the sweep does not rescan the
 * same climbers every run.
 *
 * `claimed_at` is the claim. The sweep sets it with a conditional update in the
 * same transaction as the notification row, its deliveries and their push jobs,
 * only where it is still null: two sweeps running at once, a retried job or a
 * redeploy mid-run cannot both set it, so a climber gets at most one push per
 * year. A failed enqueue rolls the claim back with everything else.
 */
export const userYearRecapPushes = pgTable(
  'user_year_recap_pushes',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recapYear: integer('recap_year').notNull(),
    /** When the sweep last read the climber's year. */
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
    /** The year's sends at that read; null when it held fewer ticks than the bar. */
    sends: integer('sends'),
    /** The UTC hour (0 to 23) the climber usually logs at; null sends in the fixed evening window. */
    sendHourUtc: smallint('send_hour_utc'),
    /** When the push was queued; null until then. */
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.recapYear] }),
    // The send step's read: unclaimed climbers of a year, by hour.
    index('user_year_recap_pushes_due_idx')
      .on(table.recapYear, table.sendHourUtc)
      .where(sql`${table.claimedAt} IS NULL`),
  ],
);

export type UserYearRecapPush = typeof userYearRecapPushes.$inferSelect;

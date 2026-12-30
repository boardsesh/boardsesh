import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { COMMENT_REPORT_REASONS } from './comment-reports';
import { gyms } from './gyms';

/** `staff`: taken down, or replaced by the next one. `admin`: by our team, or the gym changed hands. `report`: by our team, over a report. */
export const GYM_NOTICE_REMOVAL_REASONS = ['staff', 'admin', 'report'] as const;

/**
 * Gym notices (docs/product/gym-notices.md): one short text a gym's staff show
 * their climbers in the app. It never changes: posting again takes the old one
 * down and writes a new row, so a report always points at the words it is about.
 *
 * Rows are never deleted by the app. The posts of the last day are counted from
 * them, and an admin reads a reported notice after its staff replaced it.
 */
export const gymNotices = pgTable(
  'gym_notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gymId: bigint('gym_id', { mode: 'number' })
      .notNull()
      .references(() => gyms.id, { onDelete: 'cascade' }),
    /** Read by admins only. To climbers the gym is speaking. */
    authorUserId: text('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Whoever wrote it was staff of the gym then, and stays that after they leave it. */
    postedByStaff: boolean('posted_by_staff').notNull(),
    body: varchar('body', { length: 280 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Null while it is up, and on one that ran out until the gym's next post. */
    removedAt: timestamp('removed_at', { withTimezone: true }),
    removedBy: text('removed_by').references(() => users.id, { onDelete: 'set null' }),
    removalReason: text('removal_reason', { enum: GYM_NOTICE_REMOVAL_REASONS }),
  },
  (table) => [
    check('gym_notices_removal_check', sql`(${table.removedAt} IS NULL) = (${table.removalReason} IS NULL)`),
    // The read, and the rule that a gym has one notice at a time.
    uniqueIndex('gym_notices_live_idx')
      .on(table.gymId)
      .where(sql`${table.removedAt} IS NULL`),
    // How many a gym posted in the last day.
    index('gym_notices_gym_created_idx').on(table.gymId, table.createdAt),
  ],
);

/**
 * A climber's report of a gym's notice, for admins and never for the gym's own
 * staff. The `comment_reports` pattern: it hides the notice from the reporter for
 * good, and from nobody else before an admin decides. Once per climber and notice.
 */
export const gymNoticeReports = pgTable(
  'gym_notice_reports',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    noticeId: uuid('notice_id')
      .notNull()
      .references(() => gymNotices.id, { onDelete: 'cascade' }),
    /** Only admins read this. */
    reporterId: text('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason', { enum: COMMENT_REPORT_REASONS }).notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    outcome: text('outcome', { enum: ['REMOVE', 'KEEP'] }),
  },
  (table) => [
    uniqueIndex('gym_notice_reports_reporter_idx')
      .on(table.reporterId, table.noticeId)
      .where(sql`${table.reporterId} IS NOT NULL`),
    index('gym_notice_reports_notice_idx').on(table.noticeId, table.id),
    // The queue. Few rows wait, and answered ones are kept.
    index('gym_notice_reports_waiting_idx')
      .on(table.id)
      .where(sql`${table.resolvedAt} IS NULL`),
  ],
);

export type GymNoticeRow = typeof gymNotices.$inferSelect;
export type GymNoticeReportRow = typeof gymNoticeReports.$inferSelect;

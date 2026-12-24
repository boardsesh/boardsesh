import { sql } from 'drizzle-orm';
import { bigserial, check, index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

/** What can be wrong with a climber, the gravest first. */
export const CLIMBER_REPORT_REASONS = ['NAME_OR_PICTURE', 'BULLYING', 'PRETENDING', 'OTHER'] as const;

/**
 * One climber's report of another one. It changes nothing anybody can see: only an
 * admin acts on it, and the reported climber never hears that there was one.
 *
 * One waiting report per pair. After an answer they can report again, because a
 * person can do something new. Only admins read `reporter_id`. Deleting that account
 * clears it and the report stands. The reports go together with the account they are
 * about.
 */
export const climberReports = pgTable(
  'climber_reports',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    climberId: text('climber_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reporterId: text('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason', { enum: CLIMBER_REPORT_REASONS }).notNull(),
    note: text('note'),
    /** What the reporter saw. A name can be changed before an admin looks. */
    seenName: text('seen_name'),
    /** Only tells whether there is a new picture since: the old one is overwritten in place. */
    seenAvatarUrl: text('seen_avatar_url'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    outcome: text('outcome', { enum: ['NOTHING_TO_DO', 'DEALT_WITH'] }),
    /** What the admin did about it. Only admins read it. */
    adminNote: text('admin_note'),
  },
  (table) => [
    // A reporter whose account is gone is NULL, and passes.
    check('climber_reports_not_self', sql`${table.climberId} <> ${table.reporterId}`),
    uniqueIndex('climber_reports_waiting_idx')
      .on(table.climberId, table.reporterId)
      .where(sql`${table.resolvedAt} IS NULL AND ${table.reporterId} IS NOT NULL`),
    // Not partial: deleting an account looks for every report about it.
    index('climber_reports_climber_idx').on(table.climberId, table.createdAt),
    index('climber_reports_reporter_idx').on(table.reporterId),
  ],
);

export type ClimberReportRow = typeof climberReports.$inferSelect;
export type ClimberReportReasonValue = (typeof CLIMBER_REPORT_REASONS)[number];

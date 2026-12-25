import { sql } from 'drizzle-orm';
import { bigserial, check, index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { socialEntityTypeEnum } from './social';

/** What can be wrong with a comment, in the order the app shows them. */
export const COMMENT_REPORT_REASONS = ['ABUSE', 'SEXUAL', 'CHILD_OR_PRIVATE', 'SPAM', 'OTHER'] as const;

/**
 * A climber's report of somebody's comment, on anything that takes comments. It hides
 * the comment from the reporter, for good, and from nobody else: an admin decides.
 *
 * Once per climber and comment, ever. Only admins read `reporter_id`. Deleting that
 * account clears it and the report stands. The reports go with the account that wrote
 * the comment.
 */
export const commentReports = pgTable(
  'comment_reports',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    /** No foreign key: its author can delete the comment before an admin looks. */
    commentUuid: text('comment_uuid').notNull(),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** What the comment was on. For when the comment is gone. */
    entityType: socialEntityTypeEnum('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    reporterId: text('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason', { enum: COMMENT_REPORT_REASONS }).notNull(),
    note: text('note'),
    /** What the reporter read. A comment can be edited before an admin looks. */
    seenBody: text('seen_body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    outcome: text('outcome', { enum: ['REMOVE', 'KEEP'] }),
  },
  (table) => [
    // A reporter whose account is gone is NULL, and passes.
    check('comment_reports_not_own', sql`${table.authorId} <> ${table.reporterId}`),
    // In this order it also finds everything one climber reported, for every comment they read.
    uniqueIndex('comment_reports_reporter_idx')
      .on(table.reporterId, table.commentUuid)
      .where(sql`${table.reporterId} IS NOT NULL`),
    index('comment_reports_comment_idx').on(table.commentUuid, table.id),
    // Not partial: deleting an account looks for every report about what it wrote.
    index('comment_reports_author_idx').on(table.authorId),
    // The queue. Few rows wait, and answered ones are kept.
    index('comment_reports_waiting_idx')
      .on(table.id)
      .where(sql`${table.resolvedAt} IS NULL`),
  ],
);

export type CommentReportRow = typeof commentReports.$inferSelect;
export type CommentReportReasonValue = (typeof COMMENT_REPORT_REASONS)[number];

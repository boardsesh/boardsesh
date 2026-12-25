import { sql } from 'drizzle-orm';
import { bigserial, index, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

// Reports about Instagram and TikTok links on a climb, and the links that are off.
// No foreign key to `board_beta_links` or `board_climbs`, on purpose: a sync can
// remove the row of a link and bring it back. A link is known by its
// `video_identity`, `betaLinkIdentity(link)`, which every spelling of it shares.

/** What can be wrong with a link, the gravest first. */
export const BETA_LINK_REPORT_REASONS = [
  'DID_NOT_AGREE',
  'ABUSE',
  'CHILD_OR_PRIVATE',
  'SPAM',
  'NOT_THE_CLIMB',
  'OTHER',
] as const;

/**
 * One climber's report of one link on one climb. It takes the link out of the
 * reporter's sight for good, so there is one per climber and link, ever. Everybody
 * else sees it until an admin takes it off. Only admins read `reporter_id`. Deleting
 * that account clears it and the report stands, because it is about the link.
 */
export const betaLinkReports = pgTable(
  'beta_link_reports',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    boardType: text('board_type').notNull(),
    climbUuid: text('climb_uuid').notNull(),
    videoIdentity: text('video_identity').notNull(),
    /** As it was on the climb, so an admin can open it when the row is gone. */
    link: text('link').notNull(),
    reporterId: text('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason', { enum: BETA_LINK_REPORT_REASONS }).notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    outcome: text('outcome', { enum: ['TAKE_OFF', 'LEAVE_ON'] }),
  },
  (table) => [
    // In this order it also answers "did this viewer report it", on every read of a
    // link. Partial, because several reports of one link can lose their reporter.
    uniqueIndex('beta_link_reports_reporter_idx')
      .on(table.reporterId, table.videoIdentity, table.boardType, table.climbUuid)
      .where(sql`${table.reporterId} IS NOT NULL`),
    index('beta_link_reports_video_idx').on(table.videoIdentity, table.createdAt),
  ],
);

/**
 * A link that an admin took off. It is a rule for whoever reads links, not a delete:
 * the row in `board_beta_links` stays, and a sync that writes it again changes
 * nothing. The reason alone says how far it reaches: NOT_THE_CLIMB keeps the video
 * off this climb, every other reason keeps it off every climb.
 */
export const betaLinkRemovals = pgTable(
  'beta_link_removals',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    videoIdentity: text('video_identity').notNull(),
    boardType: text('board_type').notNull(),
    climbUuid: text('climb_uuid').notNull(),
    reason: text('reason', { enum: BETA_LINK_REPORT_REASONS }).notNull(),
    /** The log it hung on, to put it back by hand. No foreign key: the log can go. */
    tickUuid: text('tick_uuid'),
    removedBy: text('removed_by').references(() => users.id, { onDelete: 'set null' }),
    removedAt: timestamp('removed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('beta_link_removals_video_idx').on(table.videoIdentity, table.boardType, table.climbUuid)],
);

export type BetaLinkReportRow = typeof betaLinkReports.$inferSelect;
export type BetaLinkRemovalRow = typeof betaLinkRemovals.$inferSelect;
export type BetaLinkReportReasonValue = (typeof BETA_LINK_REPORT_REASONS)[number];

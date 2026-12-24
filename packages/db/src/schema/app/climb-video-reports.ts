import { sql } from 'drizzle-orm';
import { bigserial, boolean, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { CLIMB_VIDEO_REPORT_REASONS, hostedBetaVideos } from './hosted-beta-videos';
import { notifications } from './notifications';

/**
 * One climber's report of one video on a climb (docs/product/video-moderation.md).
 * Modelled on `spray_wall_reports`.
 *
 * One row per climber and video, ever: reporting takes the video out of the
 * reporter's sight for good, so there is no second one to make. Only admins read
 * `reporter_id`. Deleting that account clears it and the report stands, because it
 * is about the video. The reports go together with the video's row.
 */
export const climbVideoReports = pgTable(
  'climb_video_reports',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    videoId: uuid('video_id')
      .notNull()
      .references(() => hostedBetaVideos.id, { onDelete: 'cascade' }),
    reporterId: text('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason', { enum: CLIMB_VIDEO_REPORT_REASONS }).notNull(),
    note: text('note'),
    /** This report took the video away from everyone, until an admin looked. */
    hidVideo: boolean('hid_video').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    outcome: text('outcome', { enum: ['TAKE_DOWN', 'LEAVE_UP'] }),
  },
  (table) => [
    // Partial for the reason `spray_wall_reports` gives: several reports of one video
    // can lose their reporter.
    uniqueIndex('climb_video_reports_video_reporter_idx')
      .on(table.videoId, table.reporterId)
      .where(sql`${table.reporterId} IS NOT NULL`),
    index('climb_video_reports_video_idx').on(table.videoId, table.createdAt),
    index('climb_video_reports_reporter_idx').on(table.reporterId),
  ],
);

/** Climbers who may not post videos. No row means that they may. */
export const climbVideoPostingStops = pgTable('climb_video_posting_stops', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  stoppedAt: timestamp('stopped_at', { withTimezone: true }).defaultNow().notNull(),
  stoppedBy: text('stopped_by').references(() => users.id, { onDelete: 'set null' }),
});

/**
 * What a notification about a climb video says, next to its row in `notifications`,
 * like `directory_notification_context`. It keeps the climb itself and has no
 * foreign key to the video, because the notice outlives the video. Never put
 * anything in it that says who reported, or how many did.
 */
export const climbVideoNotices = pgTable('climb_video_notices', {
  notificationUuid: text('notification_uuid')
    .primaryKey()
    .references(() => notifications.uuid, { onDelete: 'cascade' }),
  videoId: uuid('video_id').notNull(),
  boardName: text('board_name').notNull(),
  climbUuid: text('climb_uuid').notNull(),
  /** For the climber who posted: why it is not up. */
  removedReason: text('removed_reason', { enum: ['CHECKING', ...CLIMB_VIDEO_REPORT_REASONS, 'WALL_OWNER'] }),
  /** For a reporter: what came of it. */
  reportOutcome: text('report_outcome', { enum: ['TAKEN_DOWN', 'LEFT_UP', 'GONE'] }),
});

export type ClimbVideoReportRow = typeof climbVideoReports.$inferSelect;
export type ClimbVideoReportReasonValue = (typeof CLIMB_VIDEO_REPORT_REASONS)[number];

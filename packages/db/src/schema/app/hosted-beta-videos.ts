import { sql } from 'drizzle-orm';
import { boolean, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

// Never store upload or playback grants here. A null owner is a durable deletion
// request, including when account erasure clears the FK.
export const hostedBetaVideos = pgTable(
  'hosted_beta_videos',
  {
    id: uuid('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    boardName: text('board_name').notNull(),
    climbUuid: text('climb_uuid').notNull(),
    angle: integer('angle').notNull(),
    isMirror: boolean('is_mirror').notNull(),
    bytes: integer('bytes').notNull(),
    status: text('status', { enum: ['UPLOADING', 'PROCESSING', 'READY', 'FAILED'] }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    cleanupAfter: timestamp('cleanup_after', { withTimezone: true }),

    // When the climber put the video on the climb. Null is a clip from the pilot,
    // which was uploaded as "only you can watch". Only postClimbVideo sets this.
    // Never backfill it: that would publish those clips.
    postedAt: timestamp('posted_at', { withTimezone: true }),

    // The edit, in milliseconds on the clip's own clock. A null end is the end of
    // the clip, and a null cover leaves the choice to the encoder.
    trimStartMs: integer('trim_start_ms'),
    trimEndMs: integer('trim_end_ms'),
    muted: boolean('muted'),
    coverAtMs: integer('cover_at_ms'),

    // What the encoder made, or why it did not. The generation names the folder
    // with the files. An older backend can write a status without these.
    generation: uuid('generation'),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    hasAudio: boolean('has_audio'),
    failureReason: text('failure_reason', {
      enum: ['TOO_LONG', 'TOO_LARGE', 'UNREADABLE', 'NO_VIDEO', 'TIMEOUT', 'EXPIRED', 'INTERNAL'],
    }),

    // Taken down.
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    hiddenReason: text('hidden_reason'),
  },
  (table) => [
    index('hosted_beta_videos_owner_idx').on(table.userId, table.boardName, table.climbUuid),
    index('hosted_beta_videos_climb_idx').on(table.boardName, table.climbUuid),
    index('hosted_beta_videos_cleanup_idx').on(table.cleanupAfter),
    // Only posted videos still on their way, which the sweep looks for every minute.
    index('hosted_beta_videos_unsettled_idx')
      .on(table.postedAt)
      .where(sql`${table.postedAt} IS NOT NULL AND ${table.generation} IS NULL AND ${table.failureReason} IS NULL`),
  ],
);

export type HostedBetaRow = typeof hostedBetaVideos.$inferSelect;

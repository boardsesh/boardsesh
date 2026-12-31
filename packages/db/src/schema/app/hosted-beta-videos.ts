import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { userBoards } from './boards';

/** What can be wrong with a climb video. The first three hide it for everyone until an admin has looked. */
export const CLIMB_VIDEO_REPORT_REASONS = [
  'DID_NOT_AGREE',
  'ABUSE',
  'CHILD_OR_PRIVATE',
  'NOT_THEIRS',
  'NOT_THE_CLIMB',
  'OTHER',
] as const;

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

    // Where it was filmed, if they said so. Who sees the name is decided on every read
    // (climbVideoBoardVisibleCondition). A merge of two boards moves it to the one that stays.
    boardId: bigint('board_id', { mode: 'number' }).references(() => userBoards.id, { onDelete: 'set null' }),

    // The size of the wall (`user_boards.size_id`), from a climber who named no board. The climb
    // has the rest of the setup. Never next to a board: who may not know which board it was
    // would learn its size. Everybody who may watch the video sees this.
    sizeId: integer('size_id'),

    // The log it is on (`boardsesh_ticks.uuid`). No foreign key, because the phone can name
    // a log that it hasn't sent yet, and a log can go first. It only counts when that log is
    // there and has the same climber, so never read this column without checking both.
    tickUuid: text('tick_uuid'),

    // A video that somebody filmed of a friend (docs/operations/hosted-beta.md, "A video for
    // a friend"). It belongs to whoever filmed it until the friend says yes, and then
    // `user_id` changes to the friend. `awaiting_since` alone keeps it from everybody else.
    // Never tell that from `for_user_id`: it goes null with the friend's account, and the
    // video must stay hidden then too.
    awaitingSince: timestamp('awaiting_since', { withTimezone: true }),
    forUserId: text('for_user_id').references(() => users.id, { onDelete: 'set null' }),
    // Who filmed it, from the friend's yes on.
    filmedById: text('filmed_by_id').references(() => users.id, { onDelete: 'set null' }),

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

    // Nobody but its climber sees it (docs/product/video-moderation.md). Without
    // `taken_down_at` that is only until an admin has looked at the reports. The
    // files go 30 days after it, or later while the climber's appeal is open.
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    hiddenReason: text('hidden_reason', { enum: [...CLIMB_VIDEO_REPORT_REASONS, 'WALL_OWNER'] }),
    takenDownAt: timestamp('taken_down_at', { withTimezone: true }),
    appealedAt: timestamp('appealed_at', { withTimezone: true }),
    appealNote: text('appeal_note'),
    appealClosedAt: timestamp('appeal_closed_at', { withTimezone: true }),

    // Since when a report or an appeal waits for an admin. The revision goes up with
    // every report, appeal and decision, so nobody decides on what they did not see.
    reviewSince: timestamp('review_since', { withTimezone: true }),
    reviewRevision: integer('review_revision').default(0).notNull(),

    // Whether the Worker has confirmed what `hidden_at` says now. False from every
    // change until it answers, and the sweep tells it until then: only the Worker can
    // end links that are out. It does not say what the Worker was told last, because
    // the Worker can have acted on a call whose answer was lost.
    workerConfirmed: boolean('worker_confirmed').default(true).notNull(),
  },
  (table) => [
    check('hosted_beta_videos_board_or_size_check', sql`${table.boardId} IS NULL OR ${table.sizeId} IS NULL`),
    index('hosted_beta_videos_owner_idx').on(table.userId, table.boardName, table.climbUuid),
    index('hosted_beta_videos_climb_idx').on(table.boardName, table.climbUuid),
    index('hosted_beta_videos_cleanup_idx').on(table.cleanupAfter),
    // The newest on one type of board, for the feed across climbs. `nullsFirst` is what a
    // plain DESC means in a query, and only the same order saves the sort.
    index('hosted_beta_videos_feed_idx')
      .on(table.boardName, table.postedAt.desc().nullsFirst(), table.id.desc().nullsFirst())
      .where(sql`${table.postedAt} IS NOT NULL AND ${table.status} = 'READY' AND ${table.hiddenAt} IS NULL`),
    // Only posted videos still on their way, which the sweep looks for every minute.
    index('hosted_beta_videos_unsettled_idx')
      .on(table.postedAt)
      .where(sql`${table.postedAt} IS NOT NULL AND ${table.generation} IS NULL AND ${table.failureReason} IS NULL`),
    // The admin queue, oldest first.
    index('hosted_beta_videos_review_idx')
      .on(table.reviewSince, table.id)
      .where(sql`${table.reviewSince} IS NOT NULL`),
    // Two more things the sweep looks for every minute.
    index('hosted_beta_videos_untold_idx')
      .on(table.id)
      .where(sql`NOT ${table.workerConfirmed}`),
    index('hosted_beta_videos_taken_down_idx')
      .on(table.takenDownAt)
      .where(sql`${table.takenDownAt} IS NOT NULL`),
    // For merging or deleting a board. Most videos have none.
    index('hosted_beta_videos_board_idx')
      .on(table.boardId)
      .where(sql`${table.boardId} IS NOT NULL`),
    // The videos of a page of logs, and those of a log that is deleted.
    index('hosted_beta_videos_tick_idx')
      .on(table.tickUuid)
      .where(sql`${table.tickUuid} IS NOT NULL`),
    // What waits too long for a yes, for the sweep.
    index('hosted_beta_videos_awaiting_idx')
      .on(table.awaitingSince)
      .where(sql`${table.awaitingSince} IS NOT NULL`),
    // What waits for one climber's yes. This one and the next also save reading the
    // whole table when an account is deleted.
    index('hosted_beta_videos_for_user_idx')
      .on(table.forUserId)
      .where(sql`${table.forUserId} IS NOT NULL`),
    index('hosted_beta_videos_filmed_by_idx')
      .on(table.filmedById)
      .where(sql`${table.filmedById} IS NOT NULL`),
  ],
);

export type HostedBetaRow = typeof hostedBetaVideos.$inferSelect;

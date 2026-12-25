import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { hostedBetaVideos } from './hosted-beta-videos';

/**
 * That a climber watched a video on a climb (docs/operations/hosted-beta.md#what-a-climber-watched).
 * One row per climber and video, updated and never a log. Only the climber's own
 * requests may read it: whoever posted the video never learns who watched.
 *
 * No index on `last_watched_at`: every watch would have to update it, and only the
 * daily clean-up looks by date.
 */
export const climbVideoWatches = pgTable(
  'climb_video_watches',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    videoId: uuid('video_id')
      .notNull()
      .references(() => hostedBetaVideos.id, { onDelete: 'cascade' }),
    firstWatchedAt: timestamp('first_watched_at', { withTimezone: true }).notNull(),
    lastWatchedAt: timestamp('last_watched_at', { withTimezone: true }).notNull(),

    // How they watched. Only while their account allows analytics: null when it
    // doesn't, and null again from the moment they say no.
    furthestMs: integer('furthest_ms'),
    watchedMs: integer('watched_ms'),
    replays: integer('replays'),
    slowedDown: boolean('slowed_down'),
    openedClimb: boolean('opened_climb'),
    putOnBoard: boolean('put_on_board'),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.videoId] }),
    // For deleting a video.
    index('climb_video_watches_video_idx').on(table.videoId),
    check(
      'climb_video_watches_detail_check',
      sql`num_nonnulls(${table.furthestMs}, ${table.watchedMs}, ${table.replays}, ${table.slowedDown}, ${table.openedClimb}, ${table.putOnBoard}) IN (0, 6)`,
    ),
  ],
);

/**
 * Whether to remember what a climber watches. No row means yes: there is one from the
 * first time they switch it or clear it. `since` is that moment, because a phone can
 * still send what it saw before.
 *
 * Its own table, not columns on `user_profiles`: that table's shape is pinned by the
 * credential writer's reviewed closure (credential-writer-acl.ts).
 */
export const climbVideoWatchSettings = pgTable('climb_video_watch_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  keepsHistory: boolean('keeps_history').notNull(),
  since: timestamp('since', { withTimezone: true }).notNull(),
});

export type ClimbVideoWatchRow = typeof climbVideoWatches.$inferSelect;

import { bigint, boolean, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';

/**
 * What a climber wants to hear about videos on climbs (docs/product/video-comments.md#notices).
 * No row means everything is on: there is one from the first time they switch something.
 */
export const climbVideoNotificationSettings = pgTable('climb_video_notification_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** Likes on their videos, in the inbox. */
  likes: boolean('likes').default(true).notNull(),
  /** Comments on their videos and replies to theirs, in the inbox. */
  comments: boolean('comments').default(true).notNull(),
  /** The same as a push. */
  commentPushes: boolean('comment_pushes').default(true).notNull(),
});

/**
 * The pushes about comments on videos of the last day, to keep to the limits: at most
 * five rows per climber, because each new one clears those older than a day.
 *
 * Only the account is a foreign key. A video or a notice that is deleted must not give
 * back what was spent on it.
 */
export const climbVideoCommentPushes = pgTable(
  'climb_video_comment_pushes',
  {
    recipientId: text('recipient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    notificationId: bigint('notification_id', { mode: 'number' }).notNull(),
    videoId: uuid('video_id').notNull(),
    pushedAt: timestamp('pushed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.recipientId, table.notificationId] })],
);

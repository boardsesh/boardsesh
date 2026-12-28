import { sql } from 'drizzle-orm';
import { pgTable, bigserial, bigint, text, timestamp, index, pgEnum } from 'drizzle-orm/pg-core';
import { users } from '../auth/users';
import { socialEntityTypeEnum, comments } from './social';

export const notificationTypeEnum = pgEnum('notification_type', [
  'app_feedback_reply',
  'new_follower',
  'comment_reply',
  'comment_on_tick',
  'comment_on_climb',
  'vote_on_tick',
  'vote_on_comment',
  'new_climb',
  'new_climb_global',
  'proposal_approved',
  'proposal_rejected',
  'proposal_vote',
  'proposal_created',
  'new_climbs_synced',
  'gym_claim_approved',
  'proposal_on_your_climb',
  'spray_wall_detection_completed',
  'follow_request',
  // Comments on an item, sent to its owner (#6385). `comment_on_tick` and
  // `comment_on_climb` above cover ticks and climbs.
  'comment_on_session',
  'comment_on_playlist',
  'comment_on_board',
  'comment_on_gym',
  // Directory reports and staff actions on boards (docs/product/directory-reports.md).
  // Sent only while the backend's `directory-reports` flag is on.
  'board_report_opened',
  'board_report_resolved',
  'board_removed_from_gym',
  'board_deleted_by_staff',
  'board_edited_by_staff',
  'gym_report_opened',
  'gym_report_resolved',
  // Claim notices; the claim guardrails PR sends them.
  'gym_claimed_with_your_board',
  'gym_claim_denied',
  // A climber's suggested setup changed a board at an unclaimed gym; sent to
  // the board's creator, who can undo it (docs/product/directory-reports.md).
  'board_setup_changed_by_climber',
  // Asking to climb on an Invite-only board (docs/product/privacy.md): the
  // request, to the board's owner, and the yes, to the climber who asked.
  'board_access_requested',
  'board_access_approved',
  // One per climber and board brand: the first time an import of that brand
  // finishes with ticks in it (services/logbook-arrival-sweep.ts). Push only:
  // the notifications feed never lists it.
  'logbook_import_arrived',
  // One per climber and recap year: the yearly recap is ready
  // (docs/product/year-recap-push.md). Push only, like the one above.
  'year_recap_ready',
  // Reports about a video on a climb (docs/product/video-moderation.md). The first
  // four go to the climber who posted it, the last one to everybody who reported it.
  'climb_video_hidden',
  'climb_video_taken_down',
  'climb_video_stays_down',
  'climb_video_restored',
  'climb_video_report_resolved',
  // Reports about a climber or a beta link. `beta_link_taken_off` goes to whoever
  // added the link, the other three to everybody who reported.
  'climber_report_answered',
  'beta_link_taken_off',
  'beta_link_report_taken_off',
  'beta_link_report_left_on',
  // Push only. The signed-in referrals dashboard owns progress and rewards.
  'referral_milestone',
  // To the climber who posted a video on a climb: somebody liked it. In the app only.
  'vote_on_climb_video',
  // To the same climber: somebody commented on it. Also a push (docs/product/video-comments.md).
  'comment_on_climb_video',
  // A video that somebody filmed of a friend (docs/operations/hosted-beta.md). The first
  // asks the friend, the other two tell whoever filmed it what came of it.
  'climb_video_for_you',
  'climb_video_approved',
  'climb_video_not_approved',
]);

export const notifications = pgTable(
  'notifications',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    uuid: text('uuid').notNull().unique(),
    recipientId: text('recipient_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    actorId: text('actor_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    type: notificationTypeEnum('type').notNull(),
    entityType: socialEntityTypeEnum('entity_type'),
    entityId: text('entity_id'),
    commentId: bigint('comment_id', { mode: 'number' }).references(() => comments.id, {
      onDelete: 'set null',
    }),
    readAt: timestamp('read_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    recipientUnreadIdx: index('notifications_recipient_unread_idx').on(
      table.recipientId,
      table.readAt,
      table.createdAt,
    ),
    recipientCreatedAtIdx: index('notifications_recipient_created_at_idx').on(table.recipientId, table.createdAt),
    deduplicationIdx: index('notifications_dedup_idx').on(table.actorId, table.recipientId, table.type, table.entityId),
    createdAtIdx: index('notifications_created_at_idx').on(table.createdAt),
    // Deleting a comment looks for the notices about it, and the foreign key empties the column.
    commentIdx: index('notifications_comment_idx').on(table.commentId),
    // For the notices about a like on it, which name it only here.
    commentEntityIdx: index('notifications_comment_entity_idx')
      .on(table.entityId)
      .where(sql`${table.entityType} = 'comment'`),
  }),
);

export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;
export type NotificationType =
  | 'app_feedback_reply'
  | 'new_follower'
  | 'comment_reply'
  | 'comment_on_tick'
  | 'comment_on_climb'
  | 'vote_on_tick'
  | 'vote_on_comment'
  | 'new_climb'
  | 'new_climb_global'
  | 'proposal_approved'
  | 'proposal_rejected'
  | 'proposal_vote'
  | 'proposal_created'
  | 'new_climbs_synced'
  | 'gym_claim_approved'
  | 'proposal_on_your_climb'
  | 'spray_wall_detection_completed'
  | 'follow_request'
  | 'comment_on_session'
  | 'comment_on_playlist'
  | 'comment_on_board'
  | 'comment_on_gym'
  | 'board_report_opened'
  | 'board_report_resolved'
  | 'board_removed_from_gym'
  | 'board_deleted_by_staff'
  | 'board_edited_by_staff'
  | 'gym_report_opened'
  | 'gym_report_resolved'
  | 'gym_claimed_with_your_board'
  | 'gym_claim_denied'
  | 'board_setup_changed_by_climber'
  | 'logbook_import_arrived'
  | 'year_recap_ready'
  | 'climb_video_hidden'
  | 'climb_video_taken_down'
  | 'climb_video_stays_down'
  | 'climb_video_restored'
  | 'climb_video_report_resolved'
  | 'climber_report_answered'
  | 'beta_link_taken_off'
  | 'beta_link_report_taken_off'
  | 'beta_link_report_left_on'
  | 'referral_milestone'
  | 'vote_on_climb_video'
  | 'comment_on_climb_video'
  | 'climb_video_for_you'
  | 'climb_video_approved'
  | 'climb_video_not_approved';

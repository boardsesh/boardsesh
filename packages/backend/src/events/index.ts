import type { Notification, SocialEvent } from '@boardsesh/shared-schema';
import { EventBroker } from './event-broker';
import { pubsub } from '../pubsub/index';
import { db, queueDatabaseEffect } from '../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { eq, and, isNull, or, sql } from 'drizzle-orm';
import {
  fanoutCommentFeedItems,
  fanoutFeedItems,
  fanoutNewClimbFeedItems,
  fanoutProposalApprovedFeedItems,
} from './feed-fanout';
import crypto from 'crypto';
import {
  resolveClimbCreatedFollowerRecipients,
  resolveClimbCreatedSubscriptionRecipients,
  resolveCommentRecipients,
  resolveVoteRecipients,
} from './recipient-resolution';
import { notifiesWithoutActor, resolveNotificationActor } from './notification-actor';
import { isHideProposalEvent } from './notification-worker';
import { resolveClimbNoMatch } from '../graphql/resolvers/shared/helpers';
import { logger } from '../utils/logger';
import { userIdsNotBlockedWith } from '../services/block-checks';
import { tellAboutVideoComment } from '../services/hosted-beta/comment-notices';
import { wasToldAboutLike } from '../services/hosted-beta/like-notices';
import { enrichVideoSocialNotices } from '../services/hosted-beta/likes';
import { isThreadPlace } from '../services/hosted-beta/log-thread';
import { standingComment } from './standing-comment';
import { writeFollowRequestNotification } from './follow-request-notifications';
import { climbStatsJoinConditions, resolvedClimbAngleSql } from '../db/queries/util/climb-stats-join';

/** The values `notifications.entity_type` actually accepts, for the guard below. */
const SOCIAL_ENTITY_TYPES = new Set<string>(dbSchema.socialEntityTypeEnum.enumValues);

export const eventBroker = new EventBroker();

/**
 * Publish a social event. If the EventBroker is initialized (Redis mode),
 * publishes to Redis Streams. Otherwise falls back to inline notification creation.
 */
export async function publishSocialEvent(event: SocialEvent): Promise<void> {
  if (queueDatabaseEffect(() => publishSocialEvent(event))) {
    return;
  }
  if (eventBroker.isInitialized()) {
    await eventBroker.publish(event);
  } else {
    // Fallback: inline notification for local-only mode
    await createInlineNotification(event);
  }
}

/**
 * Inline notification creation for when Redis Streams is not available.
 * Handles the most common event types directly.
 */
async function createInlineNotification(event: SocialEvent): Promise<void> {
  try {
    await fanoutInlineActivity(event);

    let recipientId: string | null = null;
    let notificationType: dbSchema.NotificationType | null = null;

    switch (event.type) {
      case 'follow.created': {
        // The owner approved this follow themselves; they need no notification of it.
        if (event.metadata.fromFollowRequestApproval === 'true') {
          return;
        }
        recipientId = event.metadata.followedUserId;
        notificationType = 'new_follower';
        break;
      }
      case 'follow.requested': {
        // Same locked, deduplicated write as the worker, so local-only mode
        // behaves like production.
        const followRequestRecipient = event.metadata.recipientUserId;
        if (!followRequestRecipient) {
          return;
        }
        const uuid = await writeFollowRequestNotification(event.actorId, followRequestRecipient);
        if (!uuid) {
          return;
        }
        const [requester] = await db
          .select({
            name: dbSchema.users.name,
            image: dbSchema.users.image,
            displayName: dbSchema.userProfiles.displayName,
            avatarUrl: dbSchema.userProfiles.avatarUrl,
          })
          .from(dbSchema.users)
          .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
          .where(eq(dbSchema.users.id, event.actorId))
          .limit(1);
        pubsub.publishNotificationEvent(followRequestRecipient, {
          notification: {
            uuid,
            type: 'follow_request',
            actorId: event.actorId,
            actorDisplayName: requester?.displayName || requester?.name || undefined,
            actorAvatarUrl: requester?.avatarUrl || requester?.image || undefined,
            entityType: null,
            entityId: event.actorId,
            isRead: false,
            createdAt: new Date().toISOString(),
          },
        });
        return;
      }
      case 'comment.created':
      case 'comment.reply': {
        // The worker's recipients and its read check, so local-only mode tells
        // the same people: the item's owners and, for a reply, the parent
        // comment's author, each only if they may read the comment (checked in
        // writeInlineNotification). An owner always may (#6356), so a private
        // commenter still reaches them.
        const commentUuid = event.metadata.commentUuid;
        if (!commentUuid) {
          return;
        }
        const commentRecipients = await resolveCommentRecipients(
          event.entityType,
          event.entityId,
          event.type === 'comment.reply' ? event.metadata.parentCommentId : undefined,
        );
        for (const recipient of commentRecipients) {
          if (event.entityType === 'climb_video') {
            await tellAboutVideoComment(recipient, event);
            continue;
          }
          await writeInlineNotification(event, recipient.recipientId, recipient.notificationType, commentUuid);
        }
        return;
      }
      case 'proposal.voted': {
        // Notify proposer about the vote
        const [votedProposal] = await db
          .select({ proposerId: dbSchema.climbProposals.proposerId })
          .from(dbSchema.climbProposals)
          .where(eq(dbSchema.climbProposals.uuid, event.entityId))
          .limit(1);
        if (votedProposal) {
          recipientId = votedProposal.proposerId;
          notificationType = 'proposal_vote';
        }
        break;
      }
      case 'proposal.approved': {
        const [approvedProposal] = await db
          .select({ proposerId: dbSchema.climbProposals.proposerId })
          .from(dbSchema.climbProposals)
          .where(eq(dbSchema.climbProposals.uuid, event.entityId))
          .limit(1);
        if (approvedProposal) {
          recipientId = approvedProposal.proposerId;
          notificationType = 'proposal_approved';
        }
        break;
      }
      case 'proposal.rejected': {
        const [rejectedProposal] = await db
          .select({ proposerId: dbSchema.climbProposals.proposerId })
          .from(dbSchema.climbProposals)
          .where(eq(dbSchema.climbProposals.uuid, event.entityId))
          .limit(1);
        if (rejectedProposal) {
          recipientId = rejectedProposal.proposerId;
          notificationType = 'proposal_rejected';
        }
        break;
      }
      case 'vote.cast': {
        const [voteRecipient] = await resolveVoteRecipients(event.entityType, event.entityId);
        if (
          voteRecipient &&
          !(isThreadPlace(event) && (await wasToldAboutLike(event.actorId, voteRecipient.recipientId, event)))
        ) {
          ({ recipientId, notificationType } = voteRecipient);
        }
        break;
      }
      case 'proposal.created': {
        // Multi-recipient notification (the setter + everyone who ticked the
        // climb) — handled by NotificationWorker only
        return;
      }
      case 'climb.created': {
        const boardType = event.metadata.boardType;
        const layoutId = parseInt(event.metadata.layoutId || '0', 10);
        if (!boardType || !layoutId) {
          return;
        }

        const [climb] = await db
          .select({
            uuid: dbSchema.boardClimbs.uuid,
            name: dbSchema.boardClimbs.name,
            description: dbSchema.boardClimbs.description,
            characteristics: dbSchema.boardClimbs.characteristics,
            layoutId: dbSchema.boardClimbs.layoutId,
            angle: resolvedClimbAngleSql,
            frames: dbSchema.boardClimbs.frames,
            createdAt: dbSchema.boardClimbs.createdAt,
            isDraft: dbSchema.boardClimbs.isDraft,
            isListed: dbSchema.boardClimbs.isListed,
            setterDisplayName: dbSchema.userProfiles.displayName,
            setterAvatarUrl: dbSchema.userProfiles.avatarUrl,
            difficultyName: dbSchema.boardDifficultyGrades.boulderName,
          })
          .from(dbSchema.boardClimbs)
          .leftJoin(dbSchema.users, eq(dbSchema.boardClimbs.userId, dbSchema.users.id))
          .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
          .leftJoin(dbSchema.boardClimbStats, and(...climbStatsJoinConditions()))
          .leftJoin(
            dbSchema.boardDifficultyGrades,
            and(
              eq(dbSchema.boardDifficultyGrades.boardType, dbSchema.boardClimbs.boardType),
              eq(dbSchema.boardDifficultyGrades.difficulty, dbSchema.boardClimbStats.displayDifficulty),
            ),
          )
          .where(and(eq(dbSchema.boardClimbs.uuid, event.entityId), eq(dbSchema.boardClimbs.boardType, boardType)))
          .limit(1);

        if (!climb || climb.isDraft === true || climb.isListed === false) {
          return;
        }

        const followerRecipients = await resolveClimbCreatedFollowerRecipients(event.actorId);
        const subscriberRecipients = await resolveClimbCreatedSubscriptionRecipients(
          boardType,
          layoutId,
          event.actorId,
        );
        const followerIds = new Set(followerRecipients.map((r) => r.recipientId));
        const candidates = [
          ...followerRecipients,
          ...subscriberRecipients.filter((r) => !followerIds.has(r.recipientId)),
        ].filter((r) => r.recipientId !== event.actorId);
        const mayHear = await userIdsNotBlockedWith(
          event.actorId,
          candidates.map((candidate) => candidate.recipientId),
        );
        const recipients = candidates.filter((candidate) => mayHear.has(candidate.recipientId));

        if (recipients.length === 0) {
          await fanoutNewClimbFeedItems(event);
          return;
        }

        const actorRows = await db
          .select({
            name: dbSchema.users.name,
            image: dbSchema.users.image,
            displayName: dbSchema.userProfiles.displayName,
            avatarUrl: dbSchema.userProfiles.avatarUrl,
          })
          .from(dbSchema.users)
          .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
          .where(eq(dbSchema.users.id, event.actorId))
          .limit(1);
        const actor = actorRows[0];

        // The actor is the climb's setter, and who set a published, listed
        // climb is public with it: every recipient is told who, the same as
        // the notification worker. A block between the two was filtered above.
        for (const recipient of recipients) {
          const uuid = crypto.randomUUID();
          await db.insert(dbSchema.notifications).values({
            uuid,
            recipientId: recipient.recipientId,
            actorId: event.actorId,
            type: recipient.notificationType,
            entityType: 'climb',
            entityId: event.entityId,
          });

          pubsub.publishNotificationEvent(recipient.recipientId, {
            notification: {
              uuid,
              type: recipient.notificationType,
              actorId: event.actorId,
              actorDisplayName: actor?.displayName || actor?.name || undefined,
              actorAvatarUrl: actor?.avatarUrl || actor?.image || undefined,
              entityType: 'climb',
              entityId: event.entityId,
              climbName: event.metadata.climbName || undefined,
              climbUuid: event.entityId,
              boardType,
              isRead: false,
              createdAt: new Date().toISOString(),
            },
          });
        }

        await fanoutNewClimbFeedItems(event);

        const channelKey = `${boardType}:${climb.layoutId}`;
        pubsub.publishNewClimbEvent(channelKey, {
          climb: {
            uuid: climb.uuid,
            name: climb.name ?? event.metadata.climbName,
            boardType,
            layoutId: climb.layoutId,
            setterDisplayName: climb.setterDisplayName ?? actor?.displayName ?? actor?.name ?? undefined,
            setterAvatarUrl: climb.setterAvatarUrl ?? actor?.avatarUrl ?? actor?.image ?? undefined,
            angle: climb.angle ?? null,
            frames: climb.frames ?? null,
            difficultyName: climb.difficultyName ?? event.metadata.difficultyName ?? null,
            isNoMatch: resolveClimbNoMatch(boardType, climb.characteristics, climb.description),
            createdAt: climb.createdAt ?? new Date().toISOString(),
          },
        });
        return;
      }
      case 'ascent.logged': {
        await fanoutFeedItems(event);
        // No notification for ascent.logged - it's feed-only
        return;
      }
    }

    if (!recipientId || !notificationType) {
      return;
    }
    await writeInlineNotification(event, recipientId, notificationType);
  } catch (error) {
    logger.error('[Events] Inline notification failed:', error);
  }
}

/**
 * Write one inline notification and push it: the tail every single-recipient
 * case shares, and the loop body of the multi-recipient comment case. Never to
 * the actor themselves.
 *
 * Who may be told, and who they are told acted, is the worker's own
 * `resolveNotificationActor`, asked before anything is stored or pushed: a
 * recipient who may not see a private actor gets no live push naming them
 * (#6558).
 *
 * A comment notification stores its comment, like the worker's, so the inbox
 * shows the body and reads the row by the comment rule. Each comment is its own
 * notification, as in the worker; everything else is written once per actor,
 * recipient, type and item within an hour.
 */
async function writeInlineNotification(
  event: SocialEvent,
  recipientId: string,
  notificationType: dbSchema.NotificationType,
  commentUuid?: string,
): Promise<void> {
  // `follow.created` carries entityType 'user', which is NOT a member of the
  // social_entity_type enum — passing it through threw on insert and the catch
  // below swallowed it, so a follow made no notification at all whenever Redis
  // was down. The worker path already passes null here.
  const entityType = SOCIAL_ENTITY_TYPES.has(event.entityType) ? (event.entityType as dbSchema.SocialEntityType) : null;

  const actorDecision = await resolveNotificationActor(
    recipientId,
    event.actorId,
    notificationType,
    entityType,
    event.entityId,
    commentUuid,
  );
  if (!actorDecision.send) {
    return;
  }
  const { storedActorId } = actorDecision;

  let commentId: number | undefined;
  if (commentUuid) {
    commentId = (await standingComment(commentUuid))?.id;
    if (commentId === undefined) {
      return;
    }
  } else {
    // Deduplicate: check if a similar notification already exists recently.
    // A row stored unnamed matches too, as in the worker's isDuplicate.
    const [existing] = await db
      .select({ id: dbSchema.notifications.id })
      .from(dbSchema.notifications)
      .where(
        and(
          notifiesWithoutActor(notificationType)
            ? or(eq(dbSchema.notifications.actorId, event.actorId), isNull(dbSchema.notifications.actorId))
            : eq(dbSchema.notifications.actorId, event.actorId),
          eq(dbSchema.notifications.recipientId, recipientId),
          eq(dbSchema.notifications.type, notificationType),
          eq(dbSchema.notifications.entityId, event.entityId),
          sql`${dbSchema.notifications.createdAt} > NOW() - INTERVAL '1 hour'`,
        ),
      )
      .limit(1);
    if (existing) {
      return;
    }
  }

  const uuid = crypto.randomUUID();
  await db.insert(dbSchema.notifications).values({
    uuid,
    recipientId,
    actorId: storedActorId,
    type: notificationType,
    entityType,
    entityId: event.entityId,
    commentId,
  });

  // Enrich and push via PubSub. An unnamed notification carries no actor.
  const [actor] = storedActorId
    ? await db
        .select({
          name: dbSchema.users.name,
          image: dbSchema.users.image,
          displayName: dbSchema.userProfiles.displayName,
          avatarUrl: dbSchema.userProfiles.avatarUrl,
        })
        .from(dbSchema.users)
        .leftJoin(dbSchema.userProfiles, eq(dbSchema.users.id, dbSchema.userProfiles.userId))
        .where(eq(dbSchema.users.id, storedActorId))
        .limit(1)
    : [];

  const notification: Notification = {
    uuid,
    type: notificationType,
    actorId: storedActorId,
    actorDisplayName: actor?.displayName || actor?.name || undefined,
    actorAvatarUrl: actor?.avatarUrl || actor?.image || undefined,
    entityType,
    entityId: event.entityId,
    isRead: false,
    createdAt: new Date().toISOString(),
  };
  await enrichVideoSocialNotices([notification], recipientId);
  pubsub.publishNotificationEvent(recipientId, { notification });
}

async function fanoutInlineActivity(event: SocialEvent): Promise<void> {
  try {
    if (event.type === 'comment.created' || event.type === 'comment.reply') {
      await fanoutCommentFeedItems(event);
      return;
    }

    if (event.type === 'proposal.approved') {
      // Same rule as the worker: an approved `hide` never reaches a feed.
      if (await isHideProposalEvent(event)) {
        return;
      }
      await fanoutProposalApprovedFeedItems(event);
    }
  } catch (error) {
    logger.error('[Events] Inline feed fanout failed:', error);
  }
}

export { EventBroker } from './event-broker';
export { NotificationWorker } from './notification-worker';

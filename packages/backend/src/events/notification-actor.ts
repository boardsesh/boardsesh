import type { NotificationType } from '@boardsesh/db/schema';
import { canReadSocialEntity, canSeeActorOnEntity } from '../graphql/resolvers/shared/activity-privacy';
import { isBlockedBetween } from '../services/block-checks';
import { canViewUserActivity } from '../services/privacy';

/**
 * A notification that still goes out, stored with no actor, when the recipient
 * may not see who acted. A report on the recipient's own climb reads "Someone
 * reported your climb": a proposal has no owner, so a private reporter stays
 * unnamed to the setter, but the setter still hears that their climb was
 * reported (#6385). A new climb is not one: who set a published, listed climb
 * is public with it, so it always names its setter (#6418).
 */
export function notifiesWithoutActor(type: string): boolean {
  return type === 'proposal_on_your_climb';
}

/** Whether a notification goes out and, if it does, the actor it stores (null: unnamed). */
export type NotificationActorDecision = { send: false } | { send: true; storedActorId: string | null };

/**
 * Whether a notification may reach this recipient, and who it names. Both
 * writers ask this before they store or push anything: the notification worker,
 * and the inline fallback `publishSocialEvent` takes when the broker is not up.
 * So a recipient who may not see an actor is never shown them live in either
 * mode (#6558). The inbox applies the same rules again when it is read, through
 * `notificationPrivacyCondition`.
 *
 * Never sent to the actor themselves.
 */
export async function resolveNotificationActor(
  recipientId: string,
  actorId: string,
  type: NotificationType,
  entityType: string | null,
  entityId: string,
  commentUuid?: string,
): Promise<NotificationActorDecision> {
  if (recipientId === actorId) {
    return { send: false };
  }

  // A follower is telling the recipient about themselves, so the recipient
  // seeing their name is the point, whatever the actor's own activity privacy
  // says. Unless one of them has blocked the other since. Follow requests are
  // written by handleFollowRequested, not here.
  if (type === 'new_follower') {
    return (await isBlockedBetween(recipientId, actorId)) ? { send: false } : { send: true, storedActorId: actorId };
  }

  // The owner of the item hears about every comment and like on it, private
  // commenters included: `canReadSocialEntity` admits the owner of a
  // commented item, and `canSeeActorOnEntity` the owner of a liked one.
  // A published, listed climb names its author to every recipient. Any other
  // row about a climb keeps its actor's account privacy, the author's included.
  let canSeeActor: boolean;
  if (commentUuid) {
    canSeeActor = await canReadSocialEntity('comment', commentUuid, recipientId, 'listed');
  } else if (entityType) {
    canSeeActor = await canSeeActorOnEntity(entityType, entityId, actorId, recipientId, type);
  } else {
    canSeeActor = await canViewUserActivity(recipientId, actorId);
  }
  // An inbox is a list: nothing about an unlisted climb reaches anyone but
  // its owner, the same test notificationPrivacyCondition reads with.
  if (entityType && !(await canReadSocialEntity(entityType, entityId, recipientId, 'listed'))) {
    return { send: false };
  }
  if (canSeeActor) {
    return { send: true, storedActorId: actorId };
  }
  // A report on the recipient's own climb goes out unnamed. Anything else
  // about a hidden actor is not sent.
  if (!notifiesWithoutActor(type)) {
    return { send: false };
  }
  return { send: true, storedActorId: null };
}

import { and, eq, inArray, lte, or, sql } from 'drizzle-orm';
import {
  notifications,
  requestNotificationPushBudgets,
  users,
  userProfiles,
  userBoards,
  userFollowRequests,
  resourceGrants,
} from '@boardsesh/db/schema';
import type { GroupedNotification } from '@boardsesh/shared-schema';
import type { DbTransaction } from '../db/after-commit';
import { db } from '../db/client';
import { notificationPrivacyCondition } from '../graphql/resolvers/shared/activity-privacy';
import { pushDevicesOf, queuePushTo } from './notification-push-queue';
import { pushStrings } from './push-catalogs';

export const REQUEST_PUSHES_PER_DAY = 10;

/** Inbox row, budget, devices and jobs commit together. One request costs one, regardless of device count. */
export async function enqueueRequestPush(
  transaction: DbTransaction,
  notificationUuid: string,
  recipientId: string,
): Promise<void> {
  const devices = await pushDevicesOf(transaction, recipientId);
  if (devices.length === 0) {
    return;
  }
  // Atomic upsert serializes competing request types across replicas. Keep one
  // row per recipient, independent of inbox/deletion and device churn.
  const day = new Date().toISOString().slice(0, 10);
  const budget = requestNotificationPushBudgets;
  const claimed = await transaction
    .insert(budget)
    .values({ recipientId, day, count: 1 })
    .onConflictDoUpdate({
      target: budget.recipientId,
      set: { day, count: sql`CASE WHEN ${budget.day} = ${day}::date THEN ${budget.count} + 1 ELSE 1 END` },
      // A transaction that read the clock before UTC midnight must not reset a
      // row another one already moved to the next day.
      setWhere: sql`${budget.day} < ${day}::date OR (${budget.day} = ${day}::date AND ${budget.count} < ${REQUEST_PUSHES_PER_DAY})`,
    })
    .returning({ recipientId: budget.recipientId });
  if (claimed.length === 0) {
    return;
  }
  await queuePushTo(transaction, devices, notificationUuid, recipientId);
}

type RequestType = 'follow_request' | 'board_access_requested';
// i18n-keep notifications.push.requestTitle
// i18n-keep notifications.push.requestAnonymous
// i18n-keep notifications.push.followRequestBody
// i18n-keep notifications.push.boardAccessRequestBody
export function requestPushCopy(locale: string, type: RequestType, actorName: string | null) {
  const push = pushStrings(locale);
  const template = type === 'follow_request' ? push.followRequestBody : push.boardAccessRequestBody;
  const name = actorName || push.requestAnonymous;
  // A function replacer, so a display name holding `$&` or `$'` is inserted verbatim.
  return { title: push.requestTitle, body: template.replaceAll('{{name}}', () => name) };
}

/** Same pending-state and ownership rules as the inbox, checked anew on every send attempt. */
export async function requestPushTarget(
  notificationUuid: string,
  executor: Pick<typeof db, 'select'> = db,
  matchGeneration = true,
) {
  const [notice] = await executor
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.uuid, notificationUuid),
        inArray(notifications.type, ['follow_request', 'board_access_requested']),
      ),
    )
    .limit(1);
  if (!notice) {
    return null;
  }
  const [target] = await executor
    .select({
      uuid: notifications.uuid,
      type: notifications.type,
      recipientId: notifications.recipientId,
      actorId: users.id,
      actorName: sql<string | null>`COALESCE(NULLIF(${userProfiles.displayName}, ''), ${users.name})`,
      actorAvatar: sql<string | null>`COALESCE(${userProfiles.avatarUrl}, ${users.image})`,
      entityType: notifications.entityType,
      entityId: notifications.entityId,
      boardType: userBoards.boardType,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .innerJoin(users, eq(users.id, notifications.actorId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .leftJoin(userBoards, and(eq(notifications.entityType, 'board'), eq(userBoards.uuid, notifications.entityId)))
    .leftJoin(
      userFollowRequests,
      and(
        eq(userFollowRequests.requesterId, notifications.actorId),
        eq(userFollowRequests.recipientId, notifications.recipientId),
      ),
    )
    .leftJoin(
      resourceGrants,
      and(
        eq(resourceGrants.kind, 'board'),
        eq(resourceGrants.resourceId, notifications.entityId),
        eq(resourceGrants.userId, notifications.actorId),
      ),
    )
    .where(
      and(
        eq(notifications.uuid, notificationUuid),
        eq(notifications.recipientId, notice.recipientId),
        notificationPrivacyCondition(notice.recipientId),
        // A cancelled request may be asked again while its old inbox row is
        // retained for dedup. That does not revive its queued phone alert.
        matchGeneration
          ? or(
              and(eq(notifications.type, 'follow_request'), lte(userFollowRequests.createdAt, notifications.createdAt)),
              and(
                eq(notifications.type, 'board_access_requested'),
                lte(resourceGrants.createdAt, notifications.createdAt),
              ),
            )
          : undefined,
      ),
    )
    .limit(1);
  if (!target || (target.type !== 'follow_request' && target.type !== 'board_access_requested')) {
    return null;
  }
  return { ...target, type: target.type };
}

export async function readRequestNotification(
  notificationUuid: string,
  recipientId: string,
): Promise<GroupedNotification | null> {
  const target = await requestPushTarget(notificationUuid, db, false);
  if (!target || target.recipientId !== recipientId) {
    return null;
  }
  return {
    uuid: target.uuid,
    type: target.type,
    entityType: target.entityType,
    entityId: target.entityId,
    actorCount: 1,
    actors: [{ id: target.actorId, displayName: target.actorName, avatarUrl: target.actorAvatar }],
    boardType: target.boardType,
    isRead: target.readAt !== null,
    createdAt: target.createdAt.toISOString(),
  };
}

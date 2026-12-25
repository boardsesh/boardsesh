import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { betaLinkRemovals as removals, notifications } from '@boardsesh/db/schema';
import { betaLinkIdentity, type ConnectionContext } from '@boardsesh/shared-schema';
import type { BetaLinkReportReason } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { readLinkEntityId } from '../../../services/report-answers/link-notices';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';

export const betaLinkReasonQueries = {
  // Not in the notice itself: an app that asks its feed for a field that an older server
  // doesn't have gets no feed at all.
  betaLinkTakenOffReason: async (
    _: unknown,
    { notificationUuid }: { notificationUuid: string },
    ctx: ConnectionContext,
  ): Promise<BetaLinkReportReason | null> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 60, 'beta-link-reason');
    const uuid = validateInput(z.uuid(), notificationUuid, 'notificationUuid');
    // Only whoever added the link gets this type.
    const [notice] = await db
      .select({ entityId: notifications.entityId })
      .from(notifications)
      .where(
        and(
          eq(notifications.uuid, uuid),
          eq(notifications.recipientId, ctx.userId!),
          eq(notifications.type, 'beta_link_taken_off'),
        ),
      );
    const about = readLinkEntityId(notice?.entityId);
    if (!about) {
      return null;
    }
    const [removal] = await db
      .select({ reason: removals.reason })
      .from(removals)
      .where(
        and(
          eq(removals.videoIdentity, betaLinkIdentity(about.link)),
          eq(removals.boardType, about.boardType),
          eq(removals.climbUuid, about.climbUuid),
        ),
      );
    return removal?.reason ?? null;
  },
};

import { and, eq, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { gymNoticeReports as reports, gymNotices, gyms } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../../db/client';
import { isBlockedBetween } from '../../../../services/block-checks';
import { ONE_DAY } from '../../../../services/hosted-beta/lifecycle';
import { lockAccounts } from '../../../../services/lock-accounts';
import { logger } from '../../../../utils/logger';
import { withoutQueryValues } from '../../../../utils/query-errors';
import { notFound } from '../../privacy/errors';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { requireReportingUser } from '../gym-reporting';
import { userCanEditGym, viewerCanSeeGym } from '../gyms';
import { requireNoticesOn } from './post';
import { isRunByItsStaff } from './read';
import { ReportGymNoticeSchema } from './text';

const REPORTS_A_MINUTE = 5;
const REPORTS_A_DAY = 30;

export const reportingMutations = {
  // Also one that its staff took down meanwhile: whoever has the id has read it.
  reportGymNotice: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    const reporterId = requireReportingUser(ctx);
    await requireNoticesOn();
    await applyRateLimit(ctx, REPORTS_A_MINUTE, 'gym-notice-report');
    await applyRateLimit(ctx, REPORTS_A_DAY, 'gym-notice-report', { windowMs: ONE_DAY });
    const { noticeUuid, reason, note } = validateInput(ReportGymNoticeSchema, args);

    const [found] = await db
      .select({ gym: gyms, authorId: gymNotices.authorUserId })
      .from(gymNotices)
      .innerJoin(gyms, eq(gyms.id, gymNotices.gymId))
      .where(and(eq(gymNotices.id, noticeUuid), isRunByItsStaff()));
    if (!found || !(await viewerCanSeeGym(found.gym, reporterId))) {
      notFound();
    }
    if (await userCanEditGym(found.gym, reporterId)) {
      throw new GraphQLError('You can take this notice down yourself', { extensions: { code: 'BAD_USER_INPUT' } });
    }
    if (found.authorId && (await isBlockedBetween(reporterId, found.authorId))) {
      notFound();
    }
    const reported = await db.transaction(async (tx) => {
      await lockAccounts(tx, [reporterId]);
      // An admin's answer waits for this report, or this one for the answer.
      const [notice] = await tx
        .select({ id: gymNotices.id })
        .from(gymNotices)
        .where(eq(gymNotices.id, noticeUuid))
        .for('share');
      if (!notice) {
        notFound();
      }
      // Read after the lock. `removal_reason` doesn't tell: staff may have replaced it before the answer.
      const [removed] = await tx
        .select({ id: reports.id })
        .from(reports)
        .where(and(eq(reports.noticeId, noticeUuid), eq(reports.outcome, 'REMOVE')))
        .limit(1);
      if (removed) {
        return false;
      }
      const added = await withoutQueryValues(
        tx
          .insert(reports)
          .values({ noticeId: noticeUuid, reporterId, reason, note, createdAt: new Date() })
          .onConflictDoNothing({
            target: [reports.reporterId, reports.noticeId],
            where: sql`${reports.reporterId} IS NOT NULL`,
          })
          .returning({ id: reports.id }),
      );
      return added.length > 0;
    });
    if (reported) {
      // Never who reported, and never the words.
      logger.info('[Reports] Gym notice reported', { noticeUuid, gymUuid: found.gym.uuid, reason });
    }
    return true;
  },
};

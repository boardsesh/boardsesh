import { and, asc, count, countDistinct, eq, exists, gt, inArray, isNull, min, ne, not, or, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { gymNoticeReports as reports, gymNotices as notices, gyms, userProfiles, users } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { GymNoticeReport, GymNoticeReviewPage } from '@boardsesh/shared-schema/generated';
import { db } from '../../../../db/client';
import type { DbTransaction } from '../../../../db/after-commit';
import { lockAccounts } from '../../../../services/lock-accounts';
import { logger } from '../../../../utils/logger';
import { accountFields, describeClimber } from '../../climb-videos/list';
import { ReportIdSchema } from '../../climber-reports/input';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { MAX_REPORTS_SHOWN, placeOnItem, reportPageSize } from '../../shared/report-queue';
import { requireAdmin } from '../roles';
import { staffMembership } from './read';
import { takeDownNotice } from './take-down';
import { ResolveGymNoticeReportsSchema } from './text';

/** The reports on these notices, so many on each. */
async function readReports(noticeIds: string[]) {
  const ranked = db
    .select({ id: reports.id, place: placeOnItem(reports.noticeId, reports).as('place') })
    .from(reports)
    .where(inArray(reports.noticeId, noticeIds))
    .as('ranked');
  return db
    .select({ report: reports, reporter: accountFields })
    .from(ranked)
    .innerJoin(reports, eq(reports.id, ranked.id))
    .leftJoin(users, eq(users.id, reports.reporterId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(sql`${ranked.place} <= ${MAX_REPORTS_SHOWN}`)
    .orderBy(asc(ranked.place));
}

const describeReport = ({ report, reporter }: Awaited<ReturnType<typeof readReports>>[number]): GymNoticeReport => ({
  id: String(report.id),
  reason: report.reason,
  note: report.note,
  reporter: reporter?.id ? describeClimber({ ...reporter, id: reporter.id }) : null,
  createdAt: report.createdAt.toISOString(),
  outcome: report.outcome,
  resolvedAt: report.resolvedAt?.toISOString() ?? null,
});

/**
 * Waits, and this admin may judge it: they didn't write the notice, and they don't own the
 * gym or have a place in its staff. They don't hear of the others, not even from the count.
 */
const waitsFor = (adminId: string, executor: typeof db | DbTransaction = db) =>
  and(
    isNull(reports.resolvedAt),
    exists(
      executor
        .select({ one: sql`1` })
        .from(notices)
        .innerJoin(gyms, eq(gyms.id, notices.gymId))
        .where(
          and(
            eq(notices.id, reports.noticeId),
            or(isNull(notices.authorUserId), ne(notices.authorUserId, adminId)),
            ne(gyms.ownerId, adminId),
            not(staffMembership(executor, adminId)),
          ),
        ),
    ),
  );

export const reviewQueries = {
  // Names people whatever their privacy says, and across a block. No flag: what is
  // reported can still be answered after notices are turned off.
  gymNoticeReports: async (
    _: unknown,
    { limit, cursor }: { limit?: number | null; cursor?: string | null },
    ctx: ConnectionContext,
  ): Promise<GymNoticeReviewPage> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'gym-notice-reports');
    const size = reportPageSize(limit);
    const after = cursor ? validateInput(ReportIdSchema, cursor, 'cursor') : 0;
    const isWaiting = waitsFor(ctx.userId!);
    const waiting = db
      .select({
        noticeId: reports.noticeId,
        oldest: min(reports.id).as('oldest'),
        since: min(reports.createdAt).as('since'),
        total: count().as('total'),
      })
      .from(reports)
      .where(isWaiting)
      .groupBy(reports.noticeId)
      .as('waiting');
    const rows = await db
      .select({
        notice: notices,
        gymUuid: gyms.uuid,
        gymName: gyms.name,
        author: accountFields,
        oldest: waiting.oldest,
        since: waiting.since,
        total: waiting.total,
      })
      .from(waiting)
      .innerJoin(notices, eq(notices.id, waiting.noticeId))
      .innerJoin(gyms, eq(gyms.id, notices.gymId))
      .leftJoin(users, eq(users.id, notices.authorUserId))
      .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
      .where(gt(waiting.oldest, after))
      .orderBy(asc(waiting.oldest))
      .limit(size + 1);
    const [{ total: totalCount }] = await db
      .select({ total: countDistinct(reports.noticeId) })
      .from(reports)
      .where(isWaiting);
    const page = rows.slice(0, size);
    const reportRows = await readReports(page.map(({ notice }) => notice.id));
    const now = new Date();

    const items = page.map(({ notice, gymUuid, gymName, author, since, total }) => ({
      noticeUuid: notice.id,
      gymUuid,
      gymName,
      body: notice.body,
      author: author?.id ? describeClimber({ ...author, id: author.id }) : null,
      postedAt: notice.createdAt.toISOString(),
      isLive: notice.removedAt === null && notice.expiresAt > now,
      reports: reportRows.filter(({ report }) => report.noticeId === notice.id).map(describeReport),
      waitingReports: total,
      waitingSince: since!.toISOString(),
    }));
    return { items, nextCursor: rows.length > size ? String(page.at(-1)!.oldest) : null, totalCount };
  },
};

export const reviewMutations = {
  resolveGymNoticeReports: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'gym-notice-decision');
    const { noticeUuid, decision } = validateInput(ResolveGymNoticeReportsSchema, args);
    const adminId = ctx.userId!;
    await db.transaction(async (tx) => {
      await lockAccounts(tx, [adminId]);
      await tx.select({ id: notices.id }).from(notices).where(eq(notices.id, noticeUuid)).for('no key update');
      const now = new Date();
      // The words never change, so one answer goes for every report on them.
      const answered = await tx
        .update(reports)
        .set({ outcome: decision, resolvedAt: now, resolvedBy: adminId })
        .where(and(eq(reports.noticeId, noticeUuid), waitsFor(adminId, tx)))
        .returning({ id: reports.id });
      if (answered.length === 0) {
        // Also for a notice of their own gym, whether somebody reported it or not.
        throw new GraphQLError('Something changed. Look at this notice again', {
          extensions: { code: 'GYM_NOTICE_REPORTS_CHANGED' },
        });
      }
      if (decision === 'REMOVE') {
        // Only the one that was reported. What staff put up in its place stays.
        await takeDownNotice(tx, eq(notices.id, noticeUuid), { by: adminId, reason: 'report', at: now });
      }
    });
    logger.info('[Reports] Gym notice reports answered', { noticeUuid, decision, adminId });
    return true;
  },
};

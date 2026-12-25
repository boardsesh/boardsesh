import { and, asc, count, countDistinct, eq, gt, inArray, isNull, lte, min, ne, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { climberReports as reports, climbVideoPostingStops as stops, userProfiles, users } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideoClimber, ClimberReport, ClimberReviewPage } from '@boardsesh/shared-schema/generated';
import { transactionWithAfterCommit } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { lockAccounts } from '../../../services/lock-accounts';
import { sendReportAnswers } from '../../../services/report-answers/notices';
import { logger } from '../../../utils/logger';
import { accountFields, describeClimber } from '../climb-videos/list';
import { notFound } from '../privacy/errors';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { requireAdmin } from '../social/roles';
import { ReportIdSchema, ResolveClimberReportsSchema } from './input';

const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_REPORTS_SHOWN = 50;

/**
 * The reports of these climbers, so many of each: the ones that wait, oldest first, and
 * then the newest answered. Whatever is left out is then newer than what an admin saw.
 */
async function readReports(climberIds: string[]) {
  const ranked = db
    .select({
      id: reports.id,
      place: sql<number>`row_number() OVER (PARTITION BY ${reports.climberId}
        ORDER BY CASE WHEN ${reports.resolvedAt} IS NULL THEN ${reports.id} END, ${reports.id} DESC)`.as('place'),
    })
    .from(reports)
    .where(inArray(reports.climberId, climberIds))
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

type ReportRow = Awaited<ReturnType<typeof readReports>>[number];

const describeReport = ({ report, reporter }: ReportRow, now: ClimbVideoClimber): ClimberReport => ({
  id: String(report.id),
  reason: report.reason,
  note: report.note,
  reporter: reporter?.id ? describeClimber({ ...reporter, id: reporter.id }) : null,
  nameThen: report.seenName === now.displayName ? null : report.seenName,
  pictureChanged: report.seenAvatarUrl !== now.avatarUrl,
  createdAt: report.createdAt.toISOString(),
  outcome: report.outcome,
  adminNote: report.adminNote,
  resolvedAt: report.resolvedAt?.toISOString() ?? null,
});

export const climberReviewQueries = {
  // Names people whatever their privacy says, and also when they block the admin.
  climberReports: async (
    _: unknown,
    { limit, cursor }: { limit?: number | null; cursor?: string | null },
    ctx: ConnectionContext,
  ): Promise<ClimberReviewPage> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'climber-reports');
    const size = Math.min(Math.max(limit ?? PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const after = cursor ? validateInput(ReportIdSchema, cursor, 'cursor') : 0;
    // An admin doesn't hear that they were reported either, not even from the count.
    const isWaiting = and(isNull(reports.resolvedAt), ne(reports.climberId, ctx.userId!));
    const waiting = db
      .select({
        climberId: reports.climberId,
        oldest: min(reports.id).as('oldest'),
        since: min(reports.createdAt).as('since'),
        total: count().as('total'),
      })
      .from(reports)
      .where(isWaiting)
      .groupBy(reports.climberId)
      .as('waiting');
    const rows = await db
      .select({
        climber: accountFields,
        oldest: waiting.oldest,
        since: waiting.since,
        total: waiting.total,
        postingStopped: sql<boolean>`${stops.userId} IS NOT NULL`,
      })
      .from(waiting)
      .innerJoin(users, eq(users.id, waiting.climberId))
      .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
      .leftJoin(stops, eq(stops.userId, users.id))
      .where(gt(waiting.oldest, after))
      .orderBy(asc(waiting.oldest))
      .limit(size + 1);
    const [{ total: totalCount }] = await db
      .select({ total: countDistinct(reports.climberId) })
      .from(reports)
      .where(isWaiting);
    const page = rows.slice(0, size);
    const reportRows = await readReports(page.map(({ climber }) => climber.id));

    const items = page.map(({ climber: account, oldest, since, total, postingStopped }) => {
      const climber = describeClimber(account);
      const own = reportRows.filter(({ report }) => report.climberId === climber.id);
      // An answer is only for what is in here. When another admin answers between the
      // two queries nothing in here waits, and nothing up to the oldest does either.
      const lastWaiting = own.filter(({ report }) => !report.resolvedAt).at(-1);
      return {
        climber,
        reports: own.map((row) => describeReport(row, climber)),
        waitingReports: total,
        waitingSince: since!.toISOString(),
        upTo: String(lastWaiting?.report.id ?? oldest),
        postingStopped,
      };
    });
    return { items, nextCursor: rows.length > size ? String(page.at(-1)!.oldest) : null, totalCount };
  },
};

export const climberReviewMutations = {
  resolveClimberReports: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'climber-decision');
    const { climberId, decision, upTo, note } = validateInput(ResolveClimberReportsSchema, args);
    const adminId = ctx.userId!;
    if (climberId === adminId) {
      // The same whether somebody reported them or not.
      notFound();
    }
    await transactionWithAfterCommit(async (tx) => {
      const seenByAdmin = and(eq(reports.climberId, climberId), isNull(reports.resolvedAt), lte(reports.id, upTo));
      const reporters = await tx.select({ id: reports.reporterId }).from(reports).where(seenByAdmin);
      await lockAccounts(tx, [adminId, climberId, ...reporters.map(({ id }) => id)]);
      const answered = await tx
        .update(reports)
        .set({ outcome: decision, resolvedAt: new Date(), resolvedBy: adminId, adminNote: note })
        .where(seenByAdmin)
        .returning({ reporterId: reports.reporterId });
      if (answered.length === 0) {
        throw new GraphQLError('Something changed. Look at this climber again', {
          extensions: { code: 'CLIMBER_REPORTS_CHANGED' },
        });
      }
      const type = 'climber_report_answered';
      await sendReportAnswers(
        tx,
        answered.flatMap(({ reporterId }) =>
          reporterId ? [{ recipientId: reporterId, type, entityId: climberId } as const] : [],
        ),
      );
    });
    logger.info('[Reports] Climber reports answered', { climberId, decision, adminId });
    return true;
  },
};

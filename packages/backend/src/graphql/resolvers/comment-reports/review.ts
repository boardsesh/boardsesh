import { aliasedTable, and, asc, count, countDistinct, eq, gt, inArray, isNull, min, ne, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import {
  climbVideoPostingStops as stops,
  commentReports as reports,
  comments,
  userProfiles,
  users,
} from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { CommentReport, CommentReviewPage } from '@boardsesh/shared-schema/generated';
import { transactionWithAfterCommit } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { lockAccounts } from '../../../services/lock-accounts';
import { logger } from '../../../utils/logger';
import { accountFields, describeClimber } from '../climb-videos/list';
import { ReportIdSchema } from '../climber-reports/input';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { answersUpTo, MAX_REPORTS_SHOWN, placeOnItem, reportPageSize } from '../shared/report-queue';
import { removeComment } from '../social/comment-removal';
import { requireAdmin } from '../social/roles';
import { ResolveCommentReportsSchema } from './input';
import { holdReportsOn } from './report';

/** The reports on these comments, so many on each. */
async function readReports(commentUuids: string[]) {
  const ranked = db
    .select({ id: reports.id, place: placeOnItem(reports.commentUuid, reports).as('place') })
    .from(reports)
    .where(inArray(reports.commentUuid, commentUuids))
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

const describeReport = ({ report, reporter }: ReportRow, bodyNow: string | null): CommentReport => ({
  id: String(report.id),
  reason: report.reason,
  note: report.note,
  reporter: reporter?.id ? describeClimber({ ...reporter, id: reporter.id }) : null,
  bodyThen: report.seenBody === bodyNow ? null : report.seenBody,
  createdAt: report.createdAt.toISOString(),
  outcome: report.outcome,
  resolvedAt: report.resolvedAt?.toISOString() ?? null,
});

/** An admin doesn't hear of a report on their own comment, not even from the count. */
const waitsFor = (adminId: string) => and(isNull(reports.resolvedAt), ne(reports.authorId, adminId));

export const commentReviewQueries = {
  // Shows comments and names people whatever their privacy says, and across a block.
  commentReports: async (
    _: unknown,
    { limit, cursor }: { limit?: number | null; cursor?: string | null },
    ctx: ConnectionContext,
  ): Promise<CommentReviewPage> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'comment-reports');
    const size = reportPageSize(limit);
    const after = cursor ? validateInput(ReportIdSchema, cursor, 'cursor') : 0;
    const isWaiting = waitsFor(ctx.userId!);
    const waiting = db
      .select({
        oldest: min(reports.id).as('oldest'),
        since: min(reports.createdAt).as('since'),
        total: count().as('total'),
      })
      .from(reports)
      .where(isWaiting)
      .groupBy(reports.commentUuid)
      .as('waiting');
    const comment = aliasedTable(comments, 'reported_comment');
    const answered = aliasedTable(comments, 'answered_comment');
    const rows = await db
      .select({
        first: reports,
        comment,
        repliesTo: answered.body,
        author: accountFields,
        since: waiting.since,
        total: waiting.total,
        postingStopped: sql<boolean>`${stops.userId} IS NOT NULL`,
      })
      .from(waiting)
      .innerJoin(reports, eq(reports.id, waiting.oldest))
      .innerJoin(users, eq(users.id, reports.authorId))
      .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
      .leftJoin(stops, eq(stops.userId, users.id))
      .leftJoin(comment, and(eq(comment.uuid, reports.commentUuid), isNull(comment.deletedAt)))
      .leftJoin(answered, and(eq(answered.id, comment.parentCommentId), isNull(answered.deletedAt)))
      .where(gt(waiting.oldest, after))
      .orderBy(asc(waiting.oldest))
      .limit(size + 1);
    const [{ total: totalCount }] = await db
      .select({ total: countDistinct(reports.commentUuid) })
      .from(reports)
      .where(isWaiting);
    const page = rows.slice(0, size);
    const reportRows = await readReports(page.map(({ first }) => first.commentUuid));

    const items = page.map(({ first, comment: now, repliesTo, author, since, total, postingStopped }) => {
      const { commentUuid } = first;
      const onIt = reportRows.filter(({ report }) => report.commentUuid === commentUuid);
      return {
        commentUuid,
        // Where it is now: merging two gyms takes the comments along.
        entityType: now?.entityType ?? first.entityType,
        entityId: now?.entityId ?? first.entityId,
        author: describeClimber(author),
        body: now?.body ?? null,
        repliesTo,
        commentedAt: now?.createdAt.toISOString() ?? null,
        reports: onIt.map((row) => describeReport(row, now?.body ?? null)),
        waitingReports: total,
        waitingSince: since!.toISOString(),
        upTo: answersUpTo(
          onIt.map(({ report }) => report),
          first.id,
        ),
        postingStopped,
      };
    });
    return { items, nextCursor: rows.length > size ? String(page.at(-1)!.first.id) : null, totalCount };
  },
};

export const commentReviewMutations = {
  resolveCommentReports: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'comment-decision');
    const { commentUuid, decision, upTo } = validateInput(ResolveCommentReportsSchema, args);
    const adminId = ctx.userId!;
    await transactionWithAfterCommit(async (tx) => {
      await holdReportsOn(tx, commentUuid);
      const waiting = await tx
        .select({ id: reports.id, reporterId: reports.reporterId, authorId: reports.authorId })
        .from(reports)
        .where(and(eq(reports.commentUuid, commentUuid), waitsFor(adminId)));
      const seenByAdmin = waiting.filter(({ id }) => id <= upTo);
      if (seenByAdmin.length === 0) {
        // Also for their own comment, whether somebody reported it or not.
        throw new GraphQLError('Something changed. Look at this comment again', {
          extensions: { code: 'COMMENT_REPORTS_CHANGED' },
        });
      }
      await lockAccounts(tx, [adminId, ...waiting.flatMap(({ reporterId, authorId }) => [reporterId, authorId])]);
      if (decision === 'REMOVE') {
        // The comment before its reports, like deleting a video does. It can be gone already.
        await removeComment(tx, commentUuid, sql`true`);
      }
      // Without the comment there is nothing left to decide about the later ones.
      const answered = (decision === 'REMOVE' ? waiting : seenByAdmin).map(({ id }) => id);
      await tx
        .update(reports)
        .set({ outcome: decision, resolvedAt: new Date(), resolvedBy: adminId })
        .where(inArray(reports.id, answered));
    });
    logger.info('[Reports] Comment reports answered', { commentUuid, decision, adminId });
    return true;
  },
};

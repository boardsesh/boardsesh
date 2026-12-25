import { and, eq, isNull, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { commentReports as reports, comments } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { DbTransaction } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { ONE_DAY } from '../../../services/hosted-beta/lifecycle';
import { lockAccounts } from '../../../services/lock-accounts';
import { logger } from '../../../utils/logger';
import { withoutQueryValues } from '../../../utils/query-errors';
import { notFound } from '../privacy/errors';
import { canReadSocialEntity } from '../shared/activity-privacy';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { ReportCommentSchema } from './input';

const REPORTS_A_MINUTE = 5;
const REPORTS_A_DAY = 30;
const REPORTED_COMMENT_LOCK = 0x434d4e54;

/**
 * Reports on one comment are written and answered one at a time, so that they become
 * visible in the order of their ids. An admin answers everything up to the last one they
 * saw, and without this a slower report could get in below it. Take it before anything else.
 */
export const holdReportsOn = (tx: DbTransaction, commentUuid: string) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(${REPORTED_COMMENT_LOCK}, hashtext(${commentUuid}))`);

export const commentReportMutations = {
  // No switch: whatever somebody has read, they can report. It leaves their own sight
  // (`commentInSightCondition`), and nobody else's before an admin decides.
  reportComment: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, REPORTS_A_MINUTE, 'comment-report');
    await applyRateLimit(ctx, REPORTS_A_DAY, 'comment-report', { windowMs: ONE_DAY });
    const { commentUuid, reason, note } = validateInput(ReportCommentSchema, args);
    const reporterId = ctx.userId!;
    const isThere = and(eq(comments.uuid, commentUuid), isNull(comments.deletedAt));

    const [found] = await db.select({ authorId: comments.userId }).from(comments).where(isThere);
    if (found?.authorId === reporterId) {
      throw new GraphQLError('This is your own comment', { extensions: { code: 'BAD_USER_INPUT' } });
    }
    // Asked either way: a quicker answer for a comment that isn't there would tell it
    // from one by somebody who blocks you.
    if (!(await canReadSocialEntity('comment', commentUuid, reporterId)) || !found) {
      // After their own report they can't read it either, and that is no mistake.
      const [earlier] = await db
        .select({ id: reports.id })
        .from(reports)
        .where(and(eq(reports.reporterId, reporterId), eq(reports.commentUuid, commentUuid)));
      if (!earlier) {
        notFound();
      }
      return true;
    }
    const reported = await db.transaction(async (tx) => {
      await holdReportsOn(tx, commentUuid);
      await lockAccounts(tx, [reporterId, found.authorId]);
      const [comment] = await tx.select().from(comments).where(isThere).for('share');
      if (!comment) {
        // Deleted since.
        notFound();
      }
      const { userId: authorId, entityType, entityId, body: seenBody } = comment;
      const report = { commentUuid, authorId, entityType, entityId, reporterId, reason, note, seenBody };
      const added = await withoutQueryValues(
        tx
          .insert(reports)
          .values({ ...report, createdAt: new Date() })
          .onConflictDoNothing({
            target: [reports.reporterId, reports.commentUuid],
            where: sql`${reports.reporterId} IS NOT NULL`,
          })
          .returning({ entityType: reports.entityType }),
      );
      return added.at(0);
    });
    if (reported) {
      // Never who reported, and never the words.
      logger.info('[Reports] Comment reported', { commentUuid, entityType: reported.entityType, reason });
    }
    return true;
  },
};

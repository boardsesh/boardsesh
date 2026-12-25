import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import type { SocialEntityType } from '@boardsesh/shared-schema';
import type { CommentReportDecision, CommentReportReason, CommentReviewPage } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { commentReportMutations, commentReportQueries } from '../../graphql/resolvers/comment-reports';
import { socialCommentQueries } from '../../graphql/resolvers/social/comments';
import { climbVideoReviewWorld, type Context } from './climb-video-review-world';
import { viewer } from './climb-video-world';
import { switchCommentsOn } from './video-comments';

type Item = { entityType: SocialEntityType; entityId: string };

/** Everybody around a climb and its videos, with one call for each thing people can do about a comment. */
export async function commentReportWorld() {
  await db.delete(schema.commentReports);
  const videos = await climbVideoReviewWorld();
  switchCommentsOn();
  const onClimb: Item = { entityType: 'climb', entityId: videos.on.climbUuid };

  /** A comment that is just there, without a check and without telling anybody. */
  async function write(userId: string, body = 'Rude', on: Item = onClimb, parentCommentId?: number) {
    const [written] = await db
      .insert(schema.comments)
      .values({ ...on, uuid: randomUUID(), userId, body, parentCommentId })
      .returning();
    return written;
  }
  /** What this viewer reads there: each text, or null for an empty place. */
  async function read(ctx: Partial<Context> & Pick<Context, 'connectionId'>, on = onClimb, parentCommentUuid?: string) {
    const context = { isAuthenticated: false, ...ctx };
    const answer = await socialCommentQueries.comments(null, { input: { ...on, parentCommentUuid } }, context);
    const bodies = answer.comments.map(({ body }) => body).reverse();
    return answer.totalCount === bodies.length ? bodies : { bodies, totalCount: answer.totalCount };
  }

  const report = (
    commentUuid: string,
    ctx: Context,
    { reason = 'ABUSE', note }: { reason?: CommentReportReason; note?: string } = {},
  ) => commentReportMutations.reportComment(null, { commentUuid, reason, note }, ctx);
  /** Somebody new every time, so nobody runs into the limits. */
  const reportByAnybody = async (commentUuid: string) => report(commentUuid, viewer(await videos.addPerson('anybody')));
  const queue = (
    page: { limit?: number; cursor?: string | null } = {},
    ctx: Context = videos.admin,
  ): Promise<CommentReviewPage> => commentReportQueries.commentReports(null, page, ctx);
  const inQueue = async (commentUuid: string) =>
    (await queue({ limit: 50 })).items.find((item) => item.commentUuid === commentUuid);
  const resolve = (
    args: { commentUuid: string; decision: CommentReportDecision; upTo: string },
    ctx: Context = videos.admin,
  ) => commentReportMutations.resolveCommentReports(null, args, ctx);
  /** Decides on what is in the queue right now. */
  const decide = async (commentUuid: string, decision: CommentReportDecision) =>
    resolve({ commentUuid, decision, upTo: (await inQueue(commentUuid))!.upTo });
  const reports = (commentUuid: string) =>
    db
      .select()
      .from(schema.commentReports)
      .where(eq(schema.commentReports.commentUuid, commentUuid))
      .orderBy(asc(schema.commentReports.id));
  async function addAdmin(boardType: string | null = null) {
    const userId = await videos.addPerson('admin');
    await db.insert(schema.communityRoles).values({ userId, role: 'admin', boardType });
    return viewer(userId);
  }

  return {
    ...videos,
    onClimb,
    write,
    read,
    report,
    reportByAnybody,
    queue,
    inQueue,
    resolve,
    decide,
    reports,
    addAdmin,
  };
}

export type CommentReportWorld = Awaited<ReturnType<typeof commentReportWorld>>;

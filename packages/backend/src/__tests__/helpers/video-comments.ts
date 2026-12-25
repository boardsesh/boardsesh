import { randomUUID } from 'node:crypto';
import { vi } from 'vite-plus/test';
import { comments } from '@boardsesh/db/schema';
import { CLIMB_VIDEO_RULES_VERSION, type ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import { climbVideoQueries } from '../../graphql/resolvers/climb-videos';
import { socialCommentMutations, socialCommentQueries } from '../../graphql/resolvers/social/comments';
import { acceptRules } from '../../services/hosted-beta/rules';

/** Comments on videos switched on for everybody, with everything else for videos. */
export const switchCommentsOn = () =>
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-posting,climb-video-watching,climb-video-comments');

/** These people agreed to the rules for videos that count now. */
export const agreeToRules = (userIds: string[]) =>
  Promise.all(userIds.map((userId) => acceptRules(userId, CLIMB_VIDEO_RULES_VERSION)));

const onVideo = (entityId: string) => ({ entityType: 'climb_video' as const, entityId });

export const comment = (videoId: string, ctx: ConnectionContext, body = 'Nice', parentCommentUuid?: string) =>
  socialCommentMutations.addComment(null, { input: { ...onVideo(videoId), body, parentCommentUuid } }, ctx);

/** A comment that is just there, without a check and without telling anybody. */
export async function writeComment(videoId: string, userId: string, body = 'Nice', parentCommentId?: number) {
  const row = { ...onVideo(videoId), uuid: randomUUID(), userId, body, parentCommentId };
  const [written] = await db.insert(comments).values(row).returning();
  return written;
}

/** What this viewer reads under the video, or under a comment on it: each text, or null for an empty place. */
export async function thread(videoId: string, ctx: ConnectionContext, parentCommentUuid?: string) {
  const answer = await socialCommentQueries.comments(null, { input: { ...onVideo(videoId), parentCommentUuid } }, ctx);
  const bodies = answer.comments.map(({ body }) => body).reverse();
  return answer.totalCount === bodies.length ? bodies : { bodies, totalCount: answer.totalCount };
}

/** The number on each video in this viewer's list, by video. */
export async function commentCounts(on: { boardName: string; climbUuid: string }, ctx: ConnectionContext) {
  const list = await climbVideoQueries.climbVideos(null, on, ctx);
  return Object.fromEntries(list.map(({ id, commentCount }) => [id, commentCount]));
}

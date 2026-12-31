// What the admins' queue of reported comments asks the server. What each field means is written down in the
// schema, `packages/shared-schema/src/schema/comment-reports.ts`.

import { GET_CLIMB_VIDEO } from '@boardsesh/graphql/operations/climb-videos';
import {
  GET_COMMENT_REPORTS,
  RESOLVE_COMMENT_REPORTS,
  type CommentReport as SchemaCommentReport,
  type CommentReportDecision,
  type CommentReviewItem as SchemaCommentReviewItem,
  type CommentReviewPage as SchemaCommentReviewPage,
} from '@boardsesh/graphql/operations/comment-reports';
import { getHttpClient } from '../graphql/client';
import { askForVideos } from '../video-post/ask-for-videos';
import type { ClimbVideo } from '../video-post/climb-video-requests';
import type { ServerAnswer } from '../video-post/server-answer';

export type { CommentReportDecision, CommentReportReason } from '@boardsesh/graphql/operations/comment-reports';

export type CommentReport = ServerAnswer<SchemaCommentReport>;
/** `upTo` goes back with the decision, so nobody answers a report they have not seen. */
export type CommentReviewItem = ServerAnswer<SchemaCommentReviewItem>;
export type CommentReviewPage = ServerAnswer<SchemaCommentReviewPage>;

/** The comment that waits longest first. */
export async function commentReports(limit: number, cursor: string | null): Promise<CommentReviewPage> {
  const answer = await getHttpClient().request<{ commentReports: CommentReviewPage }>(GET_COMMENT_REPORTS, {
    limit,
    cursor,
  });
  return answer.commentReports;
}

export async function resolveCommentReports(
  commentUuid: string,
  decision: CommentReportDecision,
  upTo: string,
): Promise<boolean> {
  const answer = await getHttpClient().request<{ resolveCommentReports: boolean }>(RESOLVE_COMMENT_REPORTS, {
    commentUuid,
    decision,
    upTo,
  });
  return answer.resolveCommentReports;
}

/** The video a comment is on. Null when it is gone, hidden or behind a block. */
export async function commentedVideo(id: string): Promise<ClimbVideo | null> {
  const answer = await askForVideos<{ climbVideo: ClimbVideo | null }>(GET_CLIMB_VIDEO, { id });
  return answer.climbVideo;
}

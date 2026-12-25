// The requests about comments that aren't in `use-social.ts`. What the server does with each is in
// docs/product/video-comments.md and docs/product/comment-reports.md.

import {
  DELETE_COMMENT,
  GET_COMMENTS,
  type DeleteCommentMutationResponse,
  type GetCommentsQueryResponse,
} from '@boardsesh/graphql/operations';
import { REMOVE_COMMENT_FROM_CLIMB_VIDEO } from '@boardsesh/graphql/operations/climb-videos';
import { SET_CONTENT_AUDIENCE, type PrivacyPublicationInput } from '@boardsesh/graphql/operations/privacy';
import { REPORT_COMMENT, type CommentReportReason } from '@boardsesh/graphql/operations/comment-reports';
import type { Comment, SocialEntityType } from '@boardsesh/shared-schema';
import { getHttpClient } from '../graphql/client';

export type { CommentReportReason };

/** What the comments are on. */
export type CommentedOn = { entityType: SocialEntityType; entityId: string };
export type CommentPage = { comments: readonly Comment[]; hasMore: boolean };

/** Newest first. With a `parentCommentUuid`, the replies to that one. */
export async function readComments(
  { entityType, entityId }: CommentedOn,
  parentCommentUuid: string | null,
  limit: number,
  offset: number,
): Promise<CommentPage> {
  const answer = await getHttpClient().request<GetCommentsQueryResponse>(GET_COMMENTS, {
    input: { entityType, entityId, ...(parentCommentUuid ? { parentCommentUuid } : {}), sortBy: 'new', limit, offset },
  });
  return answer.comments;
}

/** Who can see one of their own. */
export async function setCommentAudience(commentUuid: string, privacy: PrivacyPublicationInput): Promise<void> {
  await getHttpClient().request(SET_CONTENT_AUDIENCE, {
    input: { entityType: 'comment', entityId: commentUuid, ...privacy },
  });
}

/** Their own. */
export async function deleteComment(commentUuid: string): Promise<boolean> {
  const answer = await getHttpClient().request<DeleteCommentMutationResponse>(DELETE_COMMENT, { commentUuid });
  return answer.deleteComment;
}

/** Anybody's, off a video of their own. */
export async function removeCommentFromVideo(commentUuid: string): Promise<boolean> {
  const answer = await getHttpClient().request<{ removeCommentFromClimbVideo: boolean }>(
    REMOVE_COMMENT_FROM_CLIMB_VIDEO,
    { commentUuid },
  );
  return answer.removeCommentFromClimbVideo;
}

/** True again for one they reported before. */
export async function reportComment(
  commentUuid: string,
  reason: CommentReportReason,
  note: string | null,
): Promise<boolean> {
  const answer = await getHttpClient().request<{ reportComment: boolean }>(REPORT_COMMENT, {
    commentUuid,
    reason,
    note,
  });
  return answer.reportComment;
}

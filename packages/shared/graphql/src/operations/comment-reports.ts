import { gql } from 'graphql-request';

export type {
  CommentReport,
  CommentReportDecision,
  CommentReportReason,
  CommentReviewItem,
  CommentReviewPage,
} from '../generated/graphql';

// Reports about comments (docs/product/comment-reports.md).

export const REPORT_COMMENT = gql`
  mutation ReportComment($commentUuid: ID!, $reason: CommentReportReason!, $note: String) {
    reportComment(commentUuid: $commentUuid, reason: $reason, note: $note)
  }
`;

/** For admins. */
export const GET_COMMENT_REPORTS = gql`
  query CommentReports($limit: Int, $cursor: String) {
    commentReports(limit: $limit, cursor: $cursor) {
      items {
        commentUuid
        entityType
        entityId
        author {
          id
          displayName
          avatarUrl
        }
        body
        repliesTo
        commentedAt
        reports {
          id
          reason
          note
          reporter {
            id
            displayName
            avatarUrl
          }
          bodyThen
          createdAt
          outcome
          resolvedAt
        }
        waitingReports
        waitingSince
        upTo
        postingStopped
      }
      nextCursor
      totalCount
    }
  }
`;

/** For admins. */
export const RESOLVE_COMMENT_REPORTS = gql`
  mutation ResolveCommentReports($commentUuid: ID!, $decision: CommentReportDecision!, $upTo: ID!) {
    resolveCommentReports(commentUuid: $commentUuid, decision: $decision, upTo: $upTo)
  }
`;

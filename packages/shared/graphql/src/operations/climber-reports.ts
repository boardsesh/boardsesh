import { gql } from 'graphql-request';

export type {
  ClimberReport,
  ClimberReportDecision,
  ClimberReportReason,
  ClimberReviewItem,
  ClimberReviewPage,
} from '../generated/graphql';

// Reports about a climber (docs/product/climber-reports.md).

export const REPORT_CLIMBER = gql`
  mutation ReportClimber($userId: ID!, $reason: ClimberReportReason!, $note: String) {
    reportClimber(userId: $userId, reason: $reason, note: $note)
  }
`;

/** For admins. */
export const GET_CLIMBER_REPORTS = gql`
  query ClimberReports($limit: Int, $cursor: String) {
    climberReports(limit: $limit, cursor: $cursor) {
      items {
        climber {
          id
          displayName
          avatarUrl
        }
        reports {
          id
          reason
          note
          reporter {
            id
            displayName
            avatarUrl
          }
          nameThen
          pictureChanged
          createdAt
          outcome
          adminNote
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
export const RESOLVE_CLIMBER_REPORTS = gql`
  mutation ResolveClimberReports($climberId: ID!, $decision: ClimberReportDecision!, $upTo: ID!, $note: String) {
    resolveClimberReports(climberId: $climberId, decision: $decision, upTo: $upTo, note: $note)
  }
`;

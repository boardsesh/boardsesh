import { gql } from 'graphql-request';

export type {
  BetaLinkDecision,
  BetaLinkReport,
  BetaLinkReportReason,
  BetaLinkReviewItem,
  BetaLinkReviewPage,
  ReportBetaLinkInput,
  ResolveBetaLinkReportsInput,
} from '../generated/graphql';

// Reports about an Instagram or TikTok link on a climb (docs/product/beta-link-reports.md).

/** For any climber with an account. It leaves out the link on everything that they read from then on. */
export const REPORT_BETA_LINK = gql`
  mutation ReportBetaLink($input: ReportBetaLinkInput!) {
    reportBetaLink(input: $input)
  }
`;

/** For admins. */
export const GET_BETA_LINK_REPORTS = gql`
  query BetaLinkReports($limit: Int, $cursor: String) {
    betaLinkReports(limit: $limit, cursor: $cursor) {
      items {
        id
        boardType
        climbUuid
        climbName
        link
        thumbnail
        postedBy
        addedBy {
          id
          displayName
          avatarUrl
        }
        isOnClimb
        reports {
          id
          reason
          note
          reporter {
            id
            displayName
            avatarUrl
          }
          createdAt
          outcome
          resolvedAt
        }
        waitingReports
        waitingSince
        upTo
      }
      nextCursor
      totalCount
    }
  }
`;

/** For admins. */
export const RESOLVE_BETA_LINK_REPORTS = gql`
  mutation ResolveBetaLinkReports($input: ResolveBetaLinkReportsInput!) {
    resolveBetaLinkReports(input: $input)
  }
`;

/** For whoever added a link that came off, with the id of the notice about it. */
export const GET_BETA_LINK_TAKEN_OFF_REASON = gql`
  query BetaLinkTakenOffReason($notificationUuid: ID!) {
    betaLinkTakenOffReason(notificationUuid: $notificationUuid)
  }
`;

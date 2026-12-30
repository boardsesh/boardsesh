import { gql } from 'graphql-request';

export type {
  GymNotice,
  GymNoticeReport,
  GymNoticeReportDecision,
  GymNoticeReviewItem,
  GymNoticeReviewPage,
} from '../generated/graphql';

// A gym's notice to its climbers (docs/product/gym-notices.md).

const GYM_NOTICE_FIELDS = `
  uuid
  gymUuid
  body
  createdAt
  expiresAt
  postedByStaff
  viewerCanRemove
`;

/** The notice alone, for Home. */
export const GET_GYM_NOTICE = gql`
  query GymNotice($gymUuid: ID!) {
    gymNotice(gymUuid: $gymUuid) {
      ${GYM_NOTICE_FIELDS}
    }
  }
`;

/**
 * For the gym page and the composer: with `gym.viewerCanPostGymNotice`, so staff get the composer
 * also when nothing is up. Reading `gym` costs a lot more than the notice, so never on Home.
 */
export const GET_GYM_PAGE_NOTICE = gql`
  query GymPageNotice($gymUuid: ID!) {
    gymNotice(gymUuid: $gymUuid) {
      ${GYM_NOTICE_FIELDS}
    }
    gym(gymUuid: $gymUuid) {
      uuid
      name
      viewerCanPostGymNotice
    }
  }
`;

export const POST_GYM_NOTICE = gql`
  mutation PostGymNotice($gymUuid: ID!, $body: String!) {
    postGymNotice(gymUuid: $gymUuid, body: $body) {
      ${GYM_NOTICE_FIELDS}
    }
  }
`;

export const REMOVE_GYM_NOTICE = gql`
  mutation RemoveGymNotice($gymUuid: ID!) {
    removeGymNotice(gymUuid: $gymUuid)
  }
`;

export const REPORT_GYM_NOTICE = gql`
  mutation ReportGymNotice($noticeUuid: ID!, $reason: CommentReportReason!, $note: String) {
    reportGymNotice(noticeUuid: $noticeUuid, reason: $reason, note: $note)
  }
`;

/** For admins. */
export const GET_GYM_NOTICE_REPORTS = gql`
  query GymNoticeReports($limit: Int, $cursor: String) {
    gymNoticeReports(limit: $limit, cursor: $cursor) {
      items {
        noticeUuid
        gymUuid
        gymName
        body
        author {
          id
          displayName
          avatarUrl
        }
        postedAt
        isLive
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
      }
      nextCursor
      totalCount
    }
  }
`;

/** For admins. */
export const RESOLVE_GYM_NOTICE_REPORTS = gql`
  mutation ResolveGymNoticeReports($noticeUuid: ID!, $decision: GymNoticeReportDecision!) {
    resolveGymNoticeReports(noticeUuid: $noticeUuid, decision: $decision)
  }
`;

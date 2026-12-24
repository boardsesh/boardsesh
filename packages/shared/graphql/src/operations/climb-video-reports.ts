import { gql } from 'graphql-request';
import { CLIMB_VIDEO_FIELDS } from './climb-videos';

export type {
  ClimbVideoAppeal,
  ClimbVideoDecision,
  ClimbVideoNotice,
  ClimbVideoPostingStop,
  ClimbVideoRemovedReason,
  ClimbVideoReport,
  ClimbVideoReportOutcome,
  ClimbVideoReportReason,
  ClimbVideoReviewItem,
  ClimbVideoReviewPage,
} from '../generated/graphql';

// Reports about beta videos (docs/product/video-moderation.md). The grouped notification
// feed selects CLIMB_VIDEO_NOTICE_FIELDS, so an app that has this ships only once the backend
// that serves it is in production: an unknown field fails the whole feed.

/** What a `climb_video_*` notification is about. Interpolated, not a fragment, like DIRECTORY_NOTICE_FIELDS. */
export const CLIMB_VIDEO_NOTICE_FIELDS = `
  climbVideoNotice {
    videoId
    removedReason
    reportOutcome
  }
`;

export const REPORT_CLIMB_VIDEO = gql`
  mutation ReportClimbVideo($id: ID!, $reason: ClimbVideoReportReason!, $note: String) {
    reportClimbVideo(id: $id, reason: $reason, note: $note)
  }
`;

export const APPEAL_CLIMB_VIDEO = gql`
  mutation AppealClimbVideo($id: ID!, $note: String) {
    appealClimbVideo(id: $id, note: $note)
  }
`;

export const REMOVE_CLIMB_VIDEO_FROM_WALL = gql`
  mutation RemoveClimbVideoFromWall($id: ID!) {
    removeClimbVideoFromWall(id: $id)
  }
`;

/** For admins. */
export const GET_CLIMB_VIDEO_REPORTS = gql`
  query ClimbVideoReports($limit: Int, $cursor: String) {
    climbVideoReports(limit: $limit, cursor: $cursor) {
      items {
        video {
          ...ClimbVideoFields
        }
        playback {
          hlsUrl
          mp4Url
          posterUrl
          expiresAt
        }
        revision
        waitingSince
        reports {
          id
          reason
          note
          reporter {
            id
            displayName
            avatarUrl
          }
          hidVideo
          createdAt
          outcome
          resolvedAt
        }
        waitingReports
        appealNote
        postingStopped
      }
      nextCursor
      totalCount
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** For admins. */
export const RESOLVE_CLIMB_VIDEO_REPORTS = gql`
  mutation ResolveClimbVideoReports(
    $id: ID!
    $decision: ClimbVideoDecision!
    $revision: Int!
    $reason: ClimbVideoReportReason
  ) {
    resolveClimbVideoReports(id: $id, decision: $decision, revision: $revision, reason: $reason)
  }
`;

/** For admins. */
export const GET_CLIMB_VIDEO_POSTING_STOPS = gql`
  query ClimbVideoPostingStops($limit: Int, $offset: Int) {
    climbVideoPostingStops(limit: $limit, offset: $offset) {
      climber {
        id
        displayName
        avatarUrl
      }
      stoppedAt
    }
  }
`;

/** For admins. */
export const SET_CLIMB_VIDEO_POSTING = gql`
  mutation SetClimbVideoPosting($userId: ID!, $allowed: Boolean!) {
    setClimbVideoPosting(userId: $userId, allowed: $allowed)
  }
`;

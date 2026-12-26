import { gql } from 'graphql-request';
import { CLIMB_VIDEO_FIELDS } from './climb-videos';

export type { LogExtras } from '../generated/graphql';

// What hangs on a log besides the log itself (docs/operations/hosted-beta.md). A server from before
// this refuses the whole document, so keep these fields out of every other one: a list that works
// there now has to go on working.

/** Likes, comments and videos for a page of logs, at most 100 ids. One this viewer can't read is left out. */
export const GET_LOG_EXTRAS = gql`
  query LogExtras($tickUuids: [ID!]!) {
    logExtras(tickUuids: $tickUuids) {
      tickUuid
      likeCount
      viewerLiked
      commentCount
      videoCount
      audience
      videos {
        ...ClimbVideoFields
        logUuid
      }
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** `GET_CLIMB_VIDEOS`, and the log that each video is on. */
export const GET_CLIMB_VIDEOS_WITH_LOGS = gql`
  query ClimbVideosWithLogs($boardName: String!, $climbUuid: String!) {
    climbVideos(boardName: $boardName, climbUuid: $climbUuid) {
      ...ClimbVideoFields
      logUuid
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** `GET_USER_VIDEOS`, and the log that each video is on. */
export const GET_USER_VIDEOS_WITH_LOGS = gql`
  query UserVideosWithLogs($userId: ID!, $limit: Int, $offset: Int) {
    userVideos(userId: $userId, limit: $limit, offset: $offset) {
      ...ClimbVideoFields
      logUuid
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** `GET_CLIMB_VIDEO`, and the log it is on. */
export const GET_CLIMB_VIDEO_WITH_LOG = gql`
  query ClimbVideoWithLog($id: ID!) {
    climbVideo(id: $id) {
      ...ClimbVideoFields
      logUuid
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/** `GET_CLIMB_VIDEO_FEED`, and the log that each video is on. */
export const GET_CLIMB_VIDEO_FEED_WITH_LOGS = gql`
  query ClimbVideoFeedWithLogs($boardName: String!, $layoutId: Int!, $angle: Int!, $first: Int, $after: String) {
    climbVideoFeed(boardName: $boardName, layoutId: $layoutId, angle: $angle, first: $first, after: $after) {
      items {
        reason
        video {
          ...ClimbVideoFields
          logUuid
        }
      }
      endCursor
      hasMore
      openForHome
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

/**
 * What became of a video this climber posted, and the log it is on. `climbVideo` is null for one that is gone, but
 * also while watching is off and for whoever is signed out. The other two fields tell those apart.
 */
export const GET_OWN_CLIMB_VIDEO = gql`
  query OwnClimbVideo($id: ID!) {
    climbVideoAccess {
      canWatch
    }
    profile {
      id
    }
    climbVideo(id: $id) {
      ...ClimbVideoFields
      logUuid
    }
  }
  ${CLIMB_VIDEO_FIELDS}
`;

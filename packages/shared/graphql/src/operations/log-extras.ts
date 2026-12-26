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

import { gql } from 'graphql-request';

export type { ClimbVideoWatchInput } from '../generated/graphql';

// What a climber watched of the videos on climbs (docs/operations/hosted-beta.md). An
// older backend has none of these fields. All of them need an account.

/** At most 50. `sentAt` is the phone's clock now, taken anew for every try. True also when nothing was saved, so there is nothing to try again after it. */
export const SAVE_CLIMB_VIDEO_WATCHES = gql`
  mutation SaveClimbVideoWatches($watches: [ClimbVideoWatchInput!]!, $sentAt: String!) {
    saveClimbVideoWatches(watches: $watches, sentAt: $sentAt)
  }
`;

export const GET_VIDEO_WATCH_HISTORY = gql`
  query VideoWatchHistory {
    videoWatchHistory
    videoWatchDetail
  }
`;

/** Off also clears what is there. */
export const SET_VIDEO_WATCH_HISTORY = gql`
  mutation SetVideoWatchHistory($enabled: Boolean!) {
    setVideoWatchHistory(enabled: $enabled)
  }
`;

export const CLEAR_CLIMB_VIDEO_WATCHES = gql`
  mutation ClearClimbVideoWatches {
    clearClimbVideoWatches
  }
`;

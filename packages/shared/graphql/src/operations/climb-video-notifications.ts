import { gql } from 'graphql-request';

export type { ClimbVideoNotificationSettings, ClimbVideoNotificationSettingsInput } from '../generated/graphql';

// What a climber wants to hear about videos on climbs (docs/product/video-comments.md).
// An older backend has none of these fields. All of them need an account.

export const GET_CLIMB_VIDEO_NOTIFICATION_SETTINGS = gql`
  query ClimbVideoNotificationSettings {
    climbVideoNotificationSettings {
      likes
      comments
      commentPushes
    }
  }
`;

/** Send only what the climber switched, so two phones don't undo each other. */
export const SET_CLIMB_VIDEO_NOTIFICATION_SETTINGS = gql`
  mutation SetClimbVideoNotificationSettings($input: ClimbVideoNotificationSettingsInput!) {
    setClimbVideoNotificationSettings(input: $input) {
      likes
      comments
      commentPushes
    }
  }
`;

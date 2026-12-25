import {
  GET_CLIMB_VIDEO_NOTIFICATION_SETTINGS,
  SET_CLIMB_VIDEO_NOTIFICATION_SETTINGS,
  type ClimbVideoNotificationSettings as SchemaNoticeSettings,
} from '@boardsesh/graphql/operations/climb-video-notifications';
import {
  GET_NOTIFICATIONS,
  type GetNotificationsQueryResponse,
  type GetNotificationsQueryVariables,
} from '@boardsesh/graphql/operations/notifications';
import { getHttpClient } from '../graphql/client';
import type { ServerAnswer } from './server-answer';

/** What a climber wants to hear about videos. It is on their account, for all their phones. */
export type VideoNoticeSettings = ServerAnswer<SchemaNoticeSettings>;

export async function videoNoticeSettings(): Promise<VideoNoticeSettings> {
  const answer = await getHttpClient().request<{ climbVideoNotificationSettings: VideoNoticeSettings }>(
    GET_CLIMB_VIDEO_NOTIFICATION_SETTINGS,
  );
  return answer.climbVideoNotificationSettings;
}

/** Only what they switched, or it would undo what another phone switched meanwhile. */
export async function changeVideoNoticeSettings(change: Partial<VideoNoticeSettings>): Promise<VideoNoticeSettings> {
  const answer = await getHttpClient().request<{ setClimbVideoNotificationSettings: VideoNoticeSettings }>(
    SET_CLIMB_VIDEO_NOTIFICATION_SETTINGS,
    { input: change },
  );
  return answer.setClimbVideoNotificationSettings;
}

/** A push is an hour old at most when it goes out, so the notice is near the top. */
const NEWEST = 50;

/** Whether this notice is in the inbox of the account that is signed in. A push doesn't say who it was for. */
export async function isInTheirInbox(notificationUuid: string): Promise<boolean> {
  const { notifications } = await getHttpClient().request<
    GetNotificationsQueryResponse,
    GetNotificationsQueryVariables
  >(GET_NOTIFICATIONS, { limit: NEWEST });
  return notifications.notifications.some(({ uuid }) => uuid === notificationUuid);
}

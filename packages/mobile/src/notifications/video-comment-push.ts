import type { Notification } from 'expo-notifications';
import type { CommentsAt } from '../components/video-player/open-video';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOf = (from: unknown): string | null => (typeof from === 'string' && UUID.test(from) ? from : null);

/** A push about a comment on a video. It doesn't say which account it was for. */
export type VideoCommentPush = {
  /** `comment_on_climb_video` only ever goes to whoever posted the video. */
  type: 'comment_on_climb_video' | 'comment_reply';
  videoId: string;
  notificationUuid: string | null;
  commentsAt: CommentsAt;
};

/** Null for every other push. Without a comment to go to, it still opens the comments. */
export function videoCommentPushOf(notification: Notification): VideoCommentPush | null {
  const { type, videoId, notificationUuid, commentUuid, parentCommentUuid } = notification.request.content.data ?? {};
  const video = uuidOf(videoId);
  if ((type !== 'comment_on_climb_video' && type !== 'comment_reply') || video === null) {
    return null;
  }
  return {
    type,
    videoId: video,
    notificationUuid: uuidOf(notificationUuid),
    commentsAt: { commentUuid: uuidOf(commentUuid), parentCommentUuid: uuidOf(parentCommentUuid) },
  };
}

import { climbVideoCommentMutations } from './comments';
import { climbVideoFriendMutations, climbVideoFriendQueries } from './for-friends';
import { logExtrasQueries } from './log-extras';
import { climbVideoMutations as posting } from './mutations';
import { climbVideoNotificationMutations, climbVideoNotificationQueries } from './notification-settings';
import { climbVideoQueries as watching } from './queries';
import { climbVideoReportMutations } from './reports';
import { climbVideoReviewMutations, climbVideoReviewQueries } from './review';
import { climbVideoWatchMutations, climbVideoWatchQueries } from './watches';

export const climbVideoQueries = {
  ...watching,
  ...climbVideoFriendQueries,
  ...climbVideoNotificationQueries,
  ...climbVideoReviewQueries,
  ...climbVideoWatchQueries,
  ...logExtrasQueries,
};
export const climbVideoMutations = {
  ...posting,
  ...climbVideoFriendMutations,
  ...climbVideoCommentMutations,
  ...climbVideoNotificationMutations,
  ...climbVideoReportMutations,
  ...climbVideoReviewMutations,
  ...climbVideoWatchMutations,
};

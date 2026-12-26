import { climbVideoCommentMutations } from './comments';
import { logExtrasQueries } from './log-extras';
import { climbVideoMutations as posting } from './mutations';
import { climbVideoNotificationMutations, climbVideoNotificationQueries } from './notification-settings';
import { climbVideoQueries as watching } from './queries';
import { climbVideoReportMutations } from './reports';
import { climbVideoReviewMutations, climbVideoReviewQueries } from './review';
import { climbVideoWatchMutations, climbVideoWatchQueries } from './watches';

export const climbVideoQueries = {
  ...watching,
  ...climbVideoNotificationQueries,
  ...climbVideoReviewQueries,
  ...climbVideoWatchQueries,
  ...logExtrasQueries,
};
export const climbVideoMutations = {
  ...posting,
  ...climbVideoCommentMutations,
  ...climbVideoNotificationMutations,
  ...climbVideoReportMutations,
  ...climbVideoReviewMutations,
  ...climbVideoWatchMutations,
};

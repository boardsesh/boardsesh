import { climbVideoCommentMutations } from './comments';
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
};
export const climbVideoMutations = {
  ...posting,
  ...climbVideoCommentMutations,
  ...climbVideoNotificationMutations,
  ...climbVideoReportMutations,
  ...climbVideoReviewMutations,
  ...climbVideoWatchMutations,
};

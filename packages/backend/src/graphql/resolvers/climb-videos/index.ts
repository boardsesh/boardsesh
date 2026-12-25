import { climbVideoCommentMutations } from './comments';
import { climbVideoMutations as posting } from './mutations';
import { climbVideoQueries as watching } from './queries';
import { climbVideoReportMutations } from './reports';
import { climbVideoReviewMutations, climbVideoReviewQueries } from './review';
import { climbVideoWatchMutations, climbVideoWatchQueries } from './watches';

export const climbVideoQueries = { ...watching, ...climbVideoReviewQueries, ...climbVideoWatchQueries };
export const climbVideoMutations = {
  ...posting,
  ...climbVideoCommentMutations,
  ...climbVideoReportMutations,
  ...climbVideoReviewMutations,
  ...climbVideoWatchMutations,
};

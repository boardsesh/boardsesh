import { climbVideoMutations as posting } from './mutations';
import { climbVideoQueries as watching } from './queries';
import { climbVideoReportMutations } from './reports';
import { climbVideoReviewMutations, climbVideoReviewQueries } from './review';

export const climbVideoQueries = { ...watching, ...climbVideoReviewQueries };
export const climbVideoMutations = { ...posting, ...climbVideoReportMutations, ...climbVideoReviewMutations };

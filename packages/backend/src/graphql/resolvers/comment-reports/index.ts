import { commentReportMutations as reporting } from './report';
import { commentReviewMutations, commentReviewQueries } from './review';

export const commentReportQueries = commentReviewQueries;
export const commentReportMutations = { ...reporting, ...commentReviewMutations };

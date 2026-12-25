import { climberReportMutations as reporting } from './report';
import { climberReviewMutations, climberReviewQueries } from './review';

export const climberReportQueries = climberReviewQueries;
export const climberReportMutations = { ...reporting, ...climberReviewMutations };

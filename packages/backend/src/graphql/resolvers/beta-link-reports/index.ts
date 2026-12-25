import { betaLinkDecisionMutations } from './decide';
import { betaLinkReportMutations as reporting } from './report';
import { betaLinkReviewQueries } from './review';
import { betaLinkReasonQueries } from './taken-off-reason';

export const betaLinkReportQueries = { ...betaLinkReviewQueries, ...betaLinkReasonQueries };
export const betaLinkReportMutations = { ...reporting, ...betaLinkDecisionMutations };

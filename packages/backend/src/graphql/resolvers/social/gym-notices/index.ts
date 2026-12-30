import { postingMutations } from './post';
import { gymNoticeQuery } from './read';
import { reportingMutations } from './report';
import { reviewMutations, reviewQueries } from './review';

export { gymNoticeFieldResolvers } from './read';
export const gymNoticeQueries = { gymNotice: gymNoticeQuery, ...reviewQueries };
export const gymNoticeMutations = { ...postingMutations, ...reportingMutations, ...reviewMutations };

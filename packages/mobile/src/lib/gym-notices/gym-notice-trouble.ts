import { extractGraphqlCode, isGraphqlRateLimitedError } from '../graphql/extract-error-message';

/** Why a notice did not go up. For `failed` nobody knows, and it can be up all the same. */
export type GymNoticeTrouble = 'words' | 'link' | 'limit' | 'noStaff' | 'notStaff' | 'off' | 'busy' | 'failed';

/** What the server refuses on purpose (docs/product/gym-notices.md, "Errors"). */
const REFUSALS: ReadonlyMap<string | null, GymNoticeTrouble> = new Map([
  ['COMMENT_WORDS_REFUSED', 'words'],
  ['GYM_NOTICE_LINK', 'link'],
  ['GYM_NOTICE_LIMIT', 'limit'],
  ['GYM_HAS_NO_STAFF', 'noStaff'],
  ['FORBIDDEN', 'notStaff'],
  ['FEATURE_DISABLED', 'off'],
]);

export const gymNoticeTrouble = (error: unknown): GymNoticeTrouble =>
  REFUSALS.get(extractGraphqlCode(error)) ?? (isGraphqlRateLimitedError(error) ? 'busy' : 'failed');

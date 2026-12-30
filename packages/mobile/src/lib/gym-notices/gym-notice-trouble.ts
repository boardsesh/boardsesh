import { extractGraphqlCode, isGraphqlRateLimitedError } from '../graphql/extract-error-message';

/**
 * Why a notice did not go up. `refused`: the server said no for a reason without a line of its own. For `failed` nobody
 * knows, and it can be up all the same.
 */
export type GymNoticeTrouble =
  | 'words'
  | 'link'
  | 'limit'
  | 'noStaff'
  | 'notStaff'
  | 'off'
  | 'busy'
  | 'refused'
  | 'failed';

/** What the server refuses on purpose (docs/product/gym-notices.md, "Errors"). */
const REFUSALS: ReadonlyMap<string, GymNoticeTrouble> = new Map([
  ['COMMENT_WORDS_REFUSED', 'words'],
  ['GYM_NOTICE_LINK', 'link'],
  ['GYM_NOTICE_LIMIT', 'limit'],
  ['GYM_HAS_NO_STAFF', 'noStaff'],
  ['FORBIDDEN', 'notStaff'],
  ['FEATURE_DISABLED', 'off'],
]);

/** The server broke down on the way. The notice can have been saved before it did. */
const BREAKDOWNS: ReadonlySet<string> = new Set(['INTERNAL_SERVER_ERROR', 'SERVICE_UNAVAILABLE']);

export function gymNoticeTrouble(error: unknown): GymNoticeTrouble {
  if (isGraphqlRateLimitedError(error)) {
    return 'busy';
  }
  const code = extractGraphqlCode(error);
  if (code === null || BREAKDOWNS.has(code)) {
    return 'failed';
  }
  return REFUSALS.get(code) ?? 'refused';
}

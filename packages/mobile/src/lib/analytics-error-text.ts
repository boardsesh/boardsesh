import { sanitizeErrorForAnalytics } from '@boardsesh/analytics';
import { withoutRequest } from './graphql/without-request';

/**
 * The words of an error for an analytics event, short and without the request of a failed request. `track` takes a
 * request out too, but it can only see one that is still marked as such, and here the text is cut.
 */
export function errorTextForAnalytics(error: unknown): string {
  return sanitizeErrorForAnalytics(withoutRequest(error));
}

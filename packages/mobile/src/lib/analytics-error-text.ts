import { sanitizeErrorForAnalytics } from '@boardsesh/analytics';
import { withoutRequest } from './graphql/without-request';

/**
 * The words of an error for an analytics event, short and without the request of a failed request. The client's
 * `before_send` takes a request out too, but it finds one by a mark in the text, and that can be cut off here.
 */
export function errorTextForAnalytics(error: unknown): string {
  return sanitizeErrorForAnalytics(withoutRequest(error));
}

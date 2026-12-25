import { extractGraphqlCode } from './extract-error-message';

/**
 * What the server answered, as an error that can go to Sentry and Observe. graphql-request writes the whole
 * request into the message of its own, with every variable, and a report says who it is about and why. The
 * server's words are not in the message either: GraphQL repeats an input it refuses. `response` stays for the
 * filters of `reportHandledError`, and neither of the two reads it.
 */
export function withoutRequest(error: unknown): unknown {
  const response = typeof error === 'object' && error !== null && 'response' in error ? error.response : null;
  if (typeof response !== 'object' || response === null) {
    return error;
  }
  const { status, errors } = response as { status?: unknown; errors?: unknown };
  const why = extractGraphqlCode(error) ?? `status ${String(status)}`;
  return Object.assign(new Error(`GraphQL request failed: ${why}`), { response: { status, errors } });
}

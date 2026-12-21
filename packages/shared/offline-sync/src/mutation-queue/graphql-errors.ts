export type GraphqlErrorEntry = {
  extensions?: { code?: unknown; status?: unknown; reason?: unknown };
};

export const MAX_CAUSE_DEPTH = 3;
export const SPRAY_GRADE_REQUIRED = 'SPRAY_CLIMB_GRADE_REQUIRED';

// Match the code and reason on the same error. A graphql-request response can
// carry several errors, and a wrapper may lift one onto itself or use a cause.
function matchesGraphqlError(error: unknown, code: string, reason?: string, depth = 0): boolean {
  if (error === null || typeof error !== 'object') {
    return false;
  }
  const { errors, graphqlErrors, response, cause } = error as {
    errors?: unknown;
    graphqlErrors?: unknown;
    response?: { errors?: unknown };
    cause?: unknown;
  };
  const matches = (entry: GraphqlErrorEntry | null) =>
    entry?.extensions?.code === code && (reason === undefined || entry.extensions.reason === reason);
  return (
    matches(error as GraphqlErrorEntry) ||
    [errors, response?.errors, graphqlErrors].some((entries) => Array.isArray(entries) && entries.some(matches)) ||
    (depth < MAX_CAUSE_DEPTH &&
      cause !== undefined &&
      cause !== error &&
      matchesGraphqlError(cause, code, reason, depth + 1))
  );
}

/** Numeric extension codes are HTTP statuses, not GraphQL error codes. */
export function hasGraphqlErrorCode(error: unknown, code: string, depth = 0): boolean {
  return matchesGraphqlError(error, code, undefined, depth);
}

/** A cached spray grade can disappear before the first send reaches the server. */
export function isSprayFirstSendGradeRequired(error: unknown): boolean {
  return matchesGraphqlError(error, 'BAD_USER_INPUT', SPRAY_GRADE_REQUIRED);
}

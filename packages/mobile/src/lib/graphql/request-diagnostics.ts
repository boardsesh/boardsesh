// A document of ours can start with the fragments it uses, so the operation is at the start or after a closing brace.
const OPERATION = /(?:^|\})\s*(?:query|mutation|subscription)\s+([A-Za-z_][A-Za-z0-9_]{0,63})(?=[\s({])/;

/** The name of the operation in a GraphQL document, or null when it has none. */
export function readGraphqlOperationName(document: unknown): string | null {
  return typeof document === 'string' ? (OPERATION.exec(document)?.[1] ?? null) : null;
}

/** Extract only a GraphQL operation name, never its variables or query text. */
export function diagnosticGraphqlOperationName(body: unknown): string {
  if (typeof body !== 'string' || body.length > 256_000) {
    return 'graphql.request';
  }
  try {
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object') {
      return 'graphql.request';
    }
    const request = parsed as { operationName?: unknown; query?: unknown };
    if (typeof request.operationName === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(request.operationName)) {
      return request.operationName;
    }
    return readGraphqlOperationName(request.query) ?? 'graphql.request';
  } catch {
    /* A malformed body belongs to the existing request/error path. */
  }
  return 'graphql.request';
}

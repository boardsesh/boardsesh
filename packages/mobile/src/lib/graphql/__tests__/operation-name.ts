// The operation a test's fake GraphQL client was asked for: `GetProfileSummary`
// from a `gql` document or from a plain query string.
export function graphqlOperationName(document: unknown): string {
  if (typeof document === 'string') {
    return /(?:query|mutation)\s+(\w+)/.exec(document)?.[1] ?? 'unknown';
  }
  const definitions = (document as { definitions?: Array<{ name?: { value: string } }> }).definitions;
  return definitions?.[0]?.name?.value ?? 'unknown';
}

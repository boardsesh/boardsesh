/**
 * Group exact prefixes by length to stay under Cloudflare's expression limit.
 * substring(..., 0, length) is exactly starts_with(prefix), while one set per
 * length avoids repeating a function for every locale/root.
 */
export function buildExactPathPrefixesExpression(prefixes: readonly string[]): string {
  const prefixesByLength = new Map<number, string[]>();
  for (const prefix of prefixes) {
    const sameLength = prefixesByLength.get(prefix.length) ?? [];
    sameLength.push(prefix);
    prefixesByLength.set(prefix.length, sameLength);
  }
  return [...prefixesByLength]
    .map(
      ([length, matchingPrefixes]) =>
        `substring(http.request.uri.path, 0, ${length}) in {${matchingPrefixes.map((prefix) => `"${prefix}"`).join(' ')}}`,
    )
    .join(' or ');
}

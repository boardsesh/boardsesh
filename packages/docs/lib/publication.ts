export type DeveloperDocsPublication = 'unavailable' | 'invitation' | 'open';

/** Change this in a reviewed PR after the corresponding partner OAuth rollout. */
export const DEVELOPER_DOCS_PUBLICATION: DeveloperDocsPublication = 'invitation';

export function isDeveloperPage(slugs: readonly string[]): boolean {
  return slugs[0] === 'developers' || (slugs[0] === 'api' && slugs[1] === 'partner');
}

export function isPagePublished(
  slugs: readonly string[],
  publication: DeveloperDocsPublication = DEVELOPER_DOCS_PUBLICATION,
): boolean {
  return !isDeveloperPage(slugs) || publication !== 'unavailable';
}

export function isPageIndexable(
  slugs: readonly string[],
  publication: DeveloperDocsPublication = DEVELOPER_DOCS_PUBLICATION,
): boolean {
  return !isDeveloperPage(slugs) || publication === 'open';
}

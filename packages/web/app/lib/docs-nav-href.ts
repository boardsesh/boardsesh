import { buildDocsUrl } from '@boardsesh/docs-links';

/** www paths whose page now lives on docs.boardsesh.com, keyed by their nav analytics target. */
const DOCS_NAV_PATHS: Readonly<Record<string, string>> = {
  '/help': 'help',
  '/spraywalls': 'help/spray-walls',
};

/** The docs URL for a nav target that moved to Docs, or `null` when the target still lives on www. */
export function docsNavHref(target: string, locale: string): string | null {
  const docsPath = DOCS_NAV_PATHS[target];
  return docsPath === undefined ? null : buildDocsUrl(docsPath, locale);
}

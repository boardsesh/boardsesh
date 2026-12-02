export type DocsRedirect = {
  source: string;
  destination: string;
  permanent: boolean;
  has?: { type: 'cookie'; key: 'boardsesh-locale'; value: string }[];
};
export const DOCS_REDIRECTS_PERMANENT: boolean;
export function buildDocsRedirects(): DocsRedirect[];

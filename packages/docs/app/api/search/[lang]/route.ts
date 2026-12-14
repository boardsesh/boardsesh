import { DOCS_LANGUAGES } from '@boardsesh/docs-links';
import { createLocaleSearch } from '../../../../lib/search';

export const dynamic = 'force-static';
export const dynamicParams = false;
export function generateStaticParams() {
  return DOCS_LANGUAGES.map((lang) => ({ lang }));
}
export async function GET(_request: Request, { params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  const language = DOCS_LANGUAGES.find((candidate) => candidate === lang);
  if (!language) {
    return new Response(null, { status: 404 });
  }
  return createLocaleSearch(language).staticGET();
}

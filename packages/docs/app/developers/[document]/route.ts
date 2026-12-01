import { GUIDE_SLUGS } from '@boardsesh/developer-docs';
import { agentHeaders, guideFromDocument, guideMarkdownResponse } from '../../../lib/agent-documents';

export const dynamic = 'force-static';
export const dynamicParams = false;
export function generateStaticParams() {
  // Next static export requires nonempty params even during a publication rollback.
  // The post-export step removes these compatibility files when unavailable.
  return GUIDE_SLUGS.map((slug) => ({ document: `${slug}.md` }));
}
export async function GET(_request: Request, { params }: { params: Promise<{ document: string }> }): Promise<Response> {
  const slug = guideFromDocument((await params).document);
  return slug ? guideMarkdownResponse(slug) : new Response(null, { status: 404, headers: agentHeaders() });
}

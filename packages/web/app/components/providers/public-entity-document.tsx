import { markNeutralClimbShell } from '@/app/lib/climb-document-cache.server';
import type React from 'react';
import MarketingDocument from '@/app/components/marketing/marketing-document';
import { classifyMarketingBrowser } from '@/app/lib/marketing-platform';
import type { Locale } from '@/app/lib/i18n/config';
import { PATHNAME_HEADER } from '@/app/lib/request-pathname-header';
import { documentDisplayFont } from './document-display-font';

/**
 * Public-entity pages whose HTML is the same for every visitor, so the document renders no
 * user-agent guess either. A shared climb video (`/video?id=`) renders nothing of the video on
 * the server; middleware sets the routing pathname header, never the client.
 */
const VISITOR_NEUTRAL_PATHS = new Set(['/video']);

/** Dynamic public entities reuse the lightweight session and consent authority. */
export default function PublicEntityDocument({
  children,
  locale,
  requestHeaders,
}: {
  children: React.ReactNode;
  locale: Locale;
  requestHeaders: Headers;
}) {
  const sharedHtml = markNeutralClimbShell() || VISITOR_NEUTRAL_PATHS.has(requestHeaders.get(PATHNAME_HEADER) ?? '');
  return (
    <MarketingDocument
      locale={locale}
      displayFontClassName={documentDisplayFont.variable}
      initialBrowser={sharedHtml ? undefined : classifyMarketingBrowser(requestHeaders.get('user-agent') ?? '')}
      sharedHtml={sharedHtml}
    >
      {children}
    </MarketingDocument>
  );
}

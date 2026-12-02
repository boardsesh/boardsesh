import type React from 'react';
import MarketingDocument from '@/app/components/marketing/marketing-document';
import { classifyMarketingBrowser } from '@/app/lib/marketing-platform';
import type { Locale } from '@/app/lib/i18n/config';
import { documentDisplayFont } from './document-display-font';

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
  return (
    <MarketingDocument
      locale={locale}
      displayFontClassName={documentDisplayFont.variable}
      initialBrowser={classifyMarketingBrowser(requestHeaders.get('user-agent') ?? '')}
      sharedHtml={false}
    >
      {children}
    </MarketingDocument>
  );
}

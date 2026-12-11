import type React from 'react';
import { headers } from 'next/headers';
import { getLocale } from '@/app/lib/i18n/get-locale';
import PublicEntityDocument from '@/app/components/providers/public-entity-document';

export { generateMetadata, viewport } from '@/app/lib/seo/application-document-metadata';

/** Public detail content keeps its request-time access checks and a separate client graph. */
export default async function PublicEntityRootLayout({ children }: { children: React.ReactNode }) {
  const [locale, requestHeaders] = await Promise.all([getLocale(), headers()]);
  return (
    <PublicEntityDocument locale={locale} requestHeaders={requestHeaders}>
      {children}
    </PublicEntityDocument>
  );
}

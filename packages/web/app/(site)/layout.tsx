import type React from 'react';
import { headers } from 'next/headers';
import { getLocale } from '@/app/lib/i18n/get-locale';

export { generateMetadata, viewport } from '@/app/lib/seo/application-document-metadata';

export default async function ApplicationRootLayout({ children }: { children: React.ReactNode }) {
  const [locale, requestHeaders] = await Promise.all([getLocale(), headers()]);
  const { default: ApplicationDocument } = await import('@/app/components/providers/application-document');
  return (
    <ApplicationDocument locale={locale} requestHeaders={requestHeaders}>
      {children}
    </ApplicationDocument>
  );
}

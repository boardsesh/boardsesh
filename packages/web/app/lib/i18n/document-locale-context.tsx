'use client';

import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { isCrawlerUserAgent } from '../is-crawler';
import { marketingRoute } from '../marketing-page-cache';
import { DEFAULT_LOCALE, LOCALE_COOKIE, type Locale } from './config';

const DocumentLocaleContext = createContext<Locale>(DEFAULT_LOCALE);

/** The document's server-resolved language, independent of browser translation. */
export function DocumentLocaleProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  // A cached translation cannot set a visitor-specific cookie at the edge.
  useEffect(() => {
    if (
      locale === DEFAULT_LOCALE ||
      marketingRoute(window.location.pathname)?.locale !== locale ||
      isCrawlerUserAgent(navigator.userAgent)
    ) {
      return;
    }
    try {
      document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; SameSite=Lax; Max-Age=31536000`;
    } catch {
      // A visitor blocking cookies can still use the translated URL.
    }
  }, [locale]);
  return <DocumentLocaleContext.Provider value={locale}>{children}</DocumentLocaleContext.Provider>;
}

export function useDocumentLocale(): Locale {
  return useContext(DocumentLocaleContext);
}

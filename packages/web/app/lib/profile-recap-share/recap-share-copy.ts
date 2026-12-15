import type { Metadata } from 'next';
import type { TFunction } from 'i18next';
import type { Locale } from '@/app/lib/i18n/config';
import { localeHref } from '@/app/lib/i18n/locale-href';
import { createPageMetadata } from '@/app/lib/seo/metadata';
import { buildOgContentVersion, buildOgFamilyImageUrl } from '@/app/lib/seo/og-family';
import { recapBackendParams, recapSharePath, type RecapShareRequest } from './recap-share-params';
import type { RecapShareSummary } from './recap-share-summary.server';

/** Every word the share page and its preview say, built from the card's own numbers. */
export type RecapShareCopy = {
  displayName: string;
  /** The page's `h1` and the preview's title: "Marco's November 2026 recap". */
  heading: string;
  /** The card's headline: "12 sends over 9 days", with "so far" on a running month. */
  stats: string;
  /** The search snippet and the preview's text. */
  description: string;
  /** The image's alt text: the heading and the numbers. */
  imageAlt: string;
  /** The line inviting the visitor to log their own month. */
  ownRecap: string;
};

/** "November 2026" in the page's language. The month is a calendar label, so it is read in UTC. */
export function formatRecapMonth(month: string, locale: Locale): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, monthNumber - 1, 1)),
  );
}

export function buildRecapShareCopy(t: TFunction, locale: Locale, summary: RecapShareSummary): RecapShareCopy {
  const displayName = summary.displayName ?? t('page.displayNameFallback');
  const month = formatRecapMonth(summary.month, locale);
  const sends = t('recapShare.sends', { count: summary.sends });
  const days = t('recapShare.days', { count: summary.climbingDays });
  const stats = summary.soFar ? t('recapShare.statsSoFar', { sends, days }) : t('recapShare.stats', { sends, days });
  const heading = t('recapShare.heading', { name: displayName, month });
  return {
    displayName,
    heading,
    stats,
    description: t('recapShare.description', { month, stats }),
    imageAlt: t('recapShare.imageAlt', { heading, stats }),
    ownRecap: t('recapShare.ownRecap'),
  };
}

/**
 * The card's URL, as `og:image` and the page's own `<img>` both use it. A
 * signed link's image carries the same signature: without it a private
 * profile's card is the 404, and the page's HTML already holds the signature
 * in its own URL, so the image URL tells a reader nothing the link did not.
 */
export function recapShareImageUrl(request: RecapShareRequest, summary: RecapShareSummary): string | null {
  return buildOgFamilyImageUrl(
    'profile-recap',
    recapBackendParams(request),
    buildOgContentVersion(summary.sends, summary.climbingDays, summary.soFar, summary.displayName),
  );
}

/**
 * The page's metadata. Never indexed and never in a sitemap: a recap is a
 * moment someone shares, and a signed one is a private profile's. The canonical
 * and `og:url` are the page's own checked URL with no tracking params, and no
 * `hreflang` list: an unindexed page has no cluster to join.
 */
export function buildRecapShareMetadata(
  request: RecapShareRequest,
  summary: RecapShareSummary,
  copy: RecapShareCopy,
  locale: Locale,
): Metadata {
  const path = recapSharePath(request);
  const imageUrl = recapShareImageUrl(request, summary);
  const metadata = createPageMetadata({
    title: copy.heading,
    description: copy.description,
    ogTitle: copy.heading,
    path,
    locale,
    ...(imageUrl ? { imagePath: imageUrl } : {}),
    imageAlt: copy.imageAlt,
    robots: { index: false, follow: true, ...(request.signature ? { noimageindex: true } : {}) },
  });
  return {
    ...metadata,
    alternates: { canonical: localeHref(path, locale) },
    // Middleware sends the header too; the tag covers a copy of the HTML saved or served without it.
    referrer: 'no-referrer',
  };
}

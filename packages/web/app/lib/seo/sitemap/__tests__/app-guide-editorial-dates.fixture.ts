import { APP_GUIDE_COMPARISON, APP_GUIDE_HUB, APP_GUIDES } from '@/app/lib/seo/app-guides';

/** Editorial records are expected inputs; don't reuse the sitemap builder's date conversion. */
export const expectedAppGuideDates = [APP_GUIDE_HUB, ...APP_GUIDES, APP_GUIDE_COMPARISON].map(
  ({ path, updatedAt }) => ({ path, lastmod: `${updatedAt}T00:00:00.000Z` }),
);
export const latestAppGuideDate = expectedAppGuideDates.reduce(
  (latest, { lastmod }) => (lastmod > latest ? lastmod : latest),
  '',
);

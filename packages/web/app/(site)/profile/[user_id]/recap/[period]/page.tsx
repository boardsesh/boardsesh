import React from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import RecapShareContent from '@/app/components/recap-share/recap-share-content';
import { getServerTranslation } from '@/app/lib/i18n/server';
import { getStoreButtonLabels } from '@/app/lib/store-button-labels.server';
import {
  buildRecapShareCopy,
  buildRecapShareMetadata,
  recapShareImageUrl,
} from '@/app/lib/profile-recap-share/recap-share-copy';
import { parseRecapShareRequest, type RawSearchParams } from '@/app/lib/profile-recap-share/recap-share-params';
import { loadRecapShareSummary } from '@/app/lib/profile-recap-share/recap-share-summary.server';

type PageProps = {
  params: Promise<{ user_id: string; period: string }>;
  searchParams: Promise<RawSearchParams>;
};

/**
 * The shared month, or Next's one 404 page.
 *
 * Every refusal lands here as the same `notFound()`: a bad URL before any
 * backend call, and everything the backend refuses (a private profile without
 * the owner's signature, an expired or altered signature, a blocked, deleted
 * or unknown climber, a month with nothing to show) through its one 404. So a
 * private climber's link and a made-up id answer with the same status and the
 * same page. A backend that is down or rate limited throws instead: an error
 * page, never a false "not found".
 *
 * `generateMetadata` and the page share one backend read (React `cache`).
 */
async function resolveRecapShare({ params, searchParams }: PageProps) {
  const [{ user_id: userId, period }, query] = await Promise.all([params, searchParams]);
  const request = parseRecapShareRequest(userId, period, query);
  if (!request) {
    notFound();
  }
  const summary = await loadRecapShareSummary(request);
  if (!summary) {
    notFound();
  }
  return { request, summary };
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const { request, summary } = await resolveRecapShare(props);
  const { t, locale } = await getServerTranslation('profile');
  return buildRecapShareMetadata(request, summary, buildRecapShareCopy(t, locale, summary), locale);
}

export default async function ProfileRecapSharePage(props: PageProps) {
  const { request, summary } = await resolveRecapShare(props);
  const [{ t, locale }, storeLabels] = await Promise.all([getServerTranslation('profile'), getStoreButtonLabels()]);
  const copy = buildRecapShareCopy(t, locale, summary);

  return (
    <RecapShareContent
      userId={request.userId}
      copy={copy}
      imageUrl={recapShareImageUrl(request, summary)}
      profilePublic={summary.profilePublic}
      storeLabels={storeLabels}
      haveAppLabel={t('recapShare.haveApp')}
      openAppLabel={t('recapShare.openApp')}
      profileLinkLabel={t('recapShare.profileLink', { name: copy.displayName })}
    />
  );
}

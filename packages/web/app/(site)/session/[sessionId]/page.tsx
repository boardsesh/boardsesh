import React from 'react';
import type { Metadata } from 'next';
import { GraphQLClient } from 'graphql-request';
import { getGraphQLHttpUrl } from '@/app/lib/graphql/client';
import {
  GET_SESSION_WORKOUTS,
  type GetSessionWorkoutsQueryResponse,
  type SessionWorkoutResult,
} from '@boardsesh/graphql/operations/session-workouts';
import SessionDetailLoader from '@/app/session/[sessionId]/session-detail-loader';
import { createNoIndexMetadata, createPageMetadata } from '@/app/lib/seo/metadata';
import { getSessionOgSummary, type SessionOgSummary } from '@/app/lib/seo/dynamic-og-data';
import { buildSessionOgImageUrl, buildSessionRecapShareCopy } from '@/app/lib/seo/session-share-copy';
import { getServerTranslation } from '@/app/lib/i18n/server';
import I18nProvider from '@/app/components/providers/i18n-provider';
import { SSR_AUTHENTICATED_FETCH_TIMEOUT_MS } from '@/app/lib/ssr-fetch-deadline';
import { webClientIdentityHeaders } from '@/app/lib/client-identity';

type Props = {
  params: Promise<{ sessionId: string }>;
};

// Keep the activity read in the browser so visitors do not share the web
// server's guest quota. Workouts can still render with the page.
const fetchSessionWorkouts = React.cache(async (sessionId: string): Promise<SessionWorkoutResult[]> => {
  if (sessionId.startsWith('daily:')) {
    return [];
  }
  const client = new GraphQLClient(getGraphQLHttpUrl(), {
    headers: webClientIdentityHeaders(),
    signal: AbortSignal.timeout(SSR_AUTHENTICATED_FETCH_TIMEOUT_MS),
  });
  try {
    const data = await client.request<GetSessionWorkoutsQueryResponse>(GET_SESSION_WORKOUTS, { sessionId });
    return data.sessionWorkouts;
  } catch (err) {
    console.error('[SessionDetailPage] Failed to fetch session workouts:', sessionId, err);
    return [];
  }
});

// The indexable page and share metadata use the same public snapshot.
const readSummary = React.cache(async (sessionId: string) => {
  try {
    return await getSessionOgSummary(sessionId);
  } catch (err) {
    console.error('[SessionDetailPage] Failed to load summary:', sessionId, err);
    return null;
  }
});

function describeSession(summary: SessionOgSummary, t: Awaited<ReturnType<typeof getServerTranslation>>['t']) {
  const participantNames = summary.participantNames.join(', ');
  const sessionName = summary.sessionName;

  let description: string;
  if (summary.totalSends > 0) {
    const stats = t('detail.subtitleSends', { count: summary.totalSends });
    description = participantNames ? `${participantNames} — ${stats}` : stats;
  } else {
    description = participantNames
      ? t('detail.participantsClimbing', { names: participantNames })
      : t('detail.sessionNameOnBoardsesh', { name: sessionName });
  }

  return description;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { sessionId: rawSessionId } = await params;
  const sessionId = decodeURIComponent(rawSessionId);
  const summary = await readSummary(sessionId);
  const { t, locale } = await getServerTranslation('session');
  const path = `/session/${encodeURIComponent(sessionId)}`;

  if (!summary?.found) {
    return createNoIndexMetadata({
      title: t('metadata.detail.notFoundTitle'),
      description: t('metadata.detail.notFoundDescription'),
      path,
      locale,
      imagePath: null,
    });
  }

  const { sessionName } = summary;
  const description = describeSession(summary, t);
  const { ogTitle, ogDescription } = buildSessionRecapShareCopy(summary, locale, t);
  // Null when there is no recap card to draw: no image beats a broken one.
  const imageUrl = buildSessionOgImageUrl(sessionId, summary, 'recap');

  // Indexability is deliberately unchanged: this is the kept public share
  // surface, so flipping it to noindex is a product decision, not a hreflang
  // fix. All that changes here is that the canonical now carries its locale and
  // the full alternates set.
  return createPageMetadata({
    title: sessionName,
    description,
    ogTitle,
    ogDescription,
    path,
    locale,
    imagePath: imageUrl,
    imageAlt: sessionName,
  });
}

export default async function SessionDetailPage({ params }: Props) {
  const { sessionId: rawSessionId } = await params;
  const sessionId = decodeURIComponent(rawSessionId);
  const [workouts, summary, { t, locale }] = await Promise.all([
    fetchSessionWorkouts(sessionId),
    readSummary(sessionId),
    getServerTranslation('session'),
  ]);
  const preview = summary?.found ? (
    <header>
      <h1>{summary.sessionName}</h1>
      <p>{describeSession(summary, t)}</p>
    </header>
  ) : null;
  return (
    <I18nProvider locale={locale} namespaces={['session', 'climbs']}>
      <SessionDetailLoader sessionId={sessionId} workouts={workouts} preview={preview} />
    </I18nProvider>
  );
}

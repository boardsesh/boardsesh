import React from 'react';
import type { Metadata } from 'next';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import MuiLink from '@mui/material/Link';
import { getStoreButtonLabels } from '@/app/lib/store-button-labels.server';
import { buildSessionJoinShareCopy, buildSessionOgImageUrl } from '@/app/lib/seo/session-share-copy';
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from '@/app/lib/seo/og';
import { isDailySessionId } from '@/app/lib/seo/og-family';
import { getSessionOgSummary } from '@/app/lib/seo/dynamic-og-data';
import { getServerTranslation } from '@/app/lib/i18n/server';
import { themeTokens } from '@/app/theme/theme-config';
import LocaleLink from '@/app/components/i18n/locale-link';
import { PageShell } from '@/app/components/ui/page-shell';
import { fetchSessionInvite } from '@/app/join/[sessionId]/session-invite';
import SessionInviteInstallCta from '@/app/join/[sessionId]/session-invite-install-cta';
import SessionInviteLandingTracker from '@/app/join/[sessionId]/session-invite-landing-tracker';
import SessionInviteOpenApp from '@/app/join/[sessionId]/session-invite-open-app';

type Props = {
  params: Promise<{ sessionId: string }>;
};

// A session invite is a utility page for one crew, on every branch: live,
// ended, missing, or when the lookup itself failed.
const NO_INDEX_FOLLOW = { index: false, follow: true } as const;

/**
 * The session id as the visitor typed it. Whether the router hands over the
 * segment decoded or raw, a stray `%` must not throw: `/join/abc%2525` would
 * otherwise take the whole page down, in metadata and in the body. Text that
 * cannot be decoded is kept as it came; it then fails the id check and reads
 * as "not found".
 */
function readSessionIdParam(rawSessionId: string): string {
  try {
    return decodeURIComponent(rawSessionId);
  } catch {
    return rawSessionId;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { sessionId: rawSessionId } = await params;
  const sessionId = readSessionIdParam(rawSessionId);
  const { t, locale } = await getServerTranslation('session');

  const fallback: Metadata = {
    title: `${t('metadata.join.title')} | Boardsesh`,
    description: t('metadata.join.description'),
    robots: NO_INDEX_FOLLOW,
  };

  try {
    const [summary, invite] = await Promise.all([
      // A share-card failure must not turn a known ended session back into an invitation.
      getSessionOgSummary(sessionId).catch(() => null),
      isDailySessionId(sessionId) ? null : fetchSessionInvite(sessionId),
    ]);

    if (invite?.state === 'not_found' || (!invite && summary?.found === false)) {
      return { title: `${t('metadata.detail.notFoundTitle')} | Boardsesh`, robots: NO_INDEX_FOLLOW };
    }

    // An empty roster can mean a dormant session. The share card only knows
    // about live users and logged ticks, so keep the invite text in that case.
    if (invite?.state === 'dormant' || (invite?.state === 'live' && !summary?.isLive)) {
      const title = invite.hostName
        ? t('invitePage.headingWithHost', { name: invite.hostName })
        : t('invitePage.headingDefault');
      const description = invite.state === 'dormant' ? t('invitePage.leadDormant') : t('invitePage.leadLive');
      return {
        title: `${title} | Boardsesh`,
        description,
        robots: NO_INDEX_FOLLOW,
        openGraph: { title, description, type: 'website', url: `/join/${sessionId}` },
        twitter: { title, description, card: 'summary' },
      };
    }

    if (invite?.state === 'ended' && (!summary?.found || summary.isLive)) {
      return {
        title: `${t('invitePage.ended.title')} | Boardsesh`,
        description: t('invitePage.ended.lead'),
        robots: NO_INDEX_FOLLOW,
      };
    }

    // Without a lifecycle read, a recap cannot distinguish an ended session
    // from a dormant one with logged ticks.
    if (!summary?.found || (invite?.state === 'unavailable' && !summary.isLive)) {
      return fallback;
    }

    // A live session invites. An ended one recaps and never says Join.
    const { ogTitle, ogDescription } = buildSessionJoinShareCopy(summary, locale, t);
    const title = `${ogTitle} | Boardsesh`;
    const ogImageUrl = buildSessionOgImageUrl(sessionId, summary, 'join');

    return {
      title,
      description: ogDescription,
      robots: NO_INDEX_FOLLOW,
      openGraph: {
        title: ogTitle,
        description: ogDescription,
        type: 'website',
        url: `/join/${sessionId}`,
        images: ogImageUrl
          ? [
              {
                url: ogImageUrl,
                width: OG_IMAGE_WIDTH,
                height: OG_IMAGE_HEIGHT,
                alt: ogTitle,
              },
            ]
          : undefined,
      },
      twitter: {
        card: 'summary_large_image',
        title: ogTitle,
        description: ogDescription,
        images: ogImageUrl ? [ogImageUrl] : undefined,
      },
    };
  } catch {
    return fallback;
  }
}

/**
 * The session invite page (#6004).
 *
 * It used to render a spinner and redirect, in JavaScript, to a board list with
 * no way to get the app. Someone sent an invite who had no app saw nothing
 * about the invite at all. Now the server renders who is hosting, on which
 * board and at which gym, with both store buttons, and says plainly when a
 * session has ended or the link names nothing.
 *
 * A phone WITH the app normally never gets here: the universal link (iOS) and
 * the `/join` App Link (Android) open the app's own join screen first. The
 * exception is a link tapped inside another app's built-in browser, which
 * skips both; `SessionInviteOpenApp` is for that visitor.
 *
 * Always a 200, including for a missing session. The page still has something
 * to offer that visitor (the app), which a 404 page would not, and every branch
 * is `noindex`.
 */
export default async function JoinSessionPage({ params }: Props) {
  const { sessionId: rawSessionId } = await params;
  const sessionId = readSessionIdParam(rawSessionId);
  const [{ t }, storeLabels, invite] = await Promise.all([
    getServerTranslation('session'),
    getStoreButtonLabels(),
    fetchSessionInvite(sessionId),
  ]);
  const isJoinable = invite.state === 'live' || invite.state === 'dormant';
  // `unavailable` means the lookup failed, not that the session is gone: keep
  // the invite framing and the id, and drop only the details we could not read.
  const isInviteOpen = isJoinable || invite.state === 'unavailable';
  // A missing session has no id worth carrying into install data or analytics:
  // it is whatever text sat in the URL.
  const linkSessionId = invite.state === 'not_found' ? undefined : sessionId;

  let title: string;
  let lead: string;
  if (invite.state === 'ended') {
    title = t('invitePage.ended.title');
    lead = t('invitePage.ended.lead');
  } else if (invite.state === 'not_found') {
    title = t('invitePage.notFound.title');
    lead = t('invitePage.notFound.lead');
  } else {
    title = invite.hostName
      ? t('invitePage.headingWithHost', { name: invite.hostName })
      : t('invitePage.headingDefault');
    if (invite.state === 'live') {
      lead = t('invitePage.leadLive');
    } else if (invite.state === 'dormant') {
      lead = t('invitePage.leadDormant');
    } else {
      lead = t('invitePage.unavailable.lead');
    }
  }

  let boardValue: string | null = null;
  if (invite.boardLabel) {
    boardValue =
      invite.boardAngle != null
        ? t('invitePage.boardAtAngle', { boardLabel: invite.boardLabel, angle: invite.boardAngle })
        : invite.boardLabel;
  }
  const details = [
    { label: t('invitePage.hostLabel'), value: invite.hostName },
    { label: t('invitePage.boardLabel'), value: boardValue },
    { label: t('invitePage.gymLabel'), value: invite.gymName },
  ].filter((detail): detail is { label: string; value: string } => Boolean(detail.value));

  return (
    <PageShell title={title} lead={lead} eyebrow={t('invitePage.eyebrow')}>
      <SessionInviteLandingTracker
        sessionId={linkSessionId}
        state={invite.state}
        hasHost={invite.hostName !== null}
        hasGym={invite.gymName !== null}
      />

      {details.length > 0 && (
        <Box component="section" sx={{ mb: 4 }}>
          <Typography
            variant="subtitle1"
            component="h2"
            sx={{ fontWeight: themeTokens.typography.fontWeight.semibold, mb: 1 }}
          >
            {t('invitePage.detailsHeading')}
          </Typography>
          <Box
            component="dl"
            sx={{ m: 0, display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', columnGap: 2 }}
          >
            {details.map((detail) => (
              <React.Fragment key={detail.label}>
                <Typography component="dt" variant="body2" color="text.secondary">
                  {detail.label}
                </Typography>
                <Typography component="dd" variant="body1" sx={{ m: 0, overflowWrap: 'anywhere' }}>
                  {detail.value}
                </Typography>
              </React.Fragment>
            ))}
          </Box>
        </Box>
      )}

      <Box component="section" sx={{ mb: 4 }}>
        <Typography
          variant="subtitle1"
          component="h2"
          sx={{ fontWeight: themeTokens.typography.fontWeight.semibold, mb: 0.5 }}
        >
          {isInviteOpen ? t('invitePage.installHeading') : t('invitePage.getAppHeading')}
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ mb: 2, maxWidth: '68ch' }}>
          {isInviteOpen ? t('invitePage.installBody') : t('invitePage.getAppBody')}
        </Typography>
        <SessionInviteInstallCta sessionId={linkSessionId} labels={storeLabels} />
        {isInviteOpen && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2, maxWidth: '68ch' }}>
            {t('invitePage.haveApp')}
          </Typography>
        )}
        {isInviteOpen && <SessionInviteOpenApp sessionId={sessionId} label={t('invitePage.openInApp')} />}
      </Box>

      <MuiLink component={LocaleLink} href="/">
        {t('invitePage.learnMore')}
      </MuiLink>
    </PageShell>
  );
}

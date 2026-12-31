import React from 'react';
import Box from '@mui/material/Box';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import PublicClimbBetaList from '@/app/components/beta-videos/public-climb-beta-list';
import ClimbVideosDisclosure from '@/app/components/climb-videos/climb-videos-disclosure';
import I18nProvider from '@/app/components/providers/i18n-provider';
import { buildAppHandoffUrl } from '@/app/lib/app-handoff';
import type { FrontDoorRelatedContent } from '@/app/lib/data/front-door-data.server';
import { getServerTranslation } from '@/app/lib/i18n/server';
import { themeTokens } from '@/app/theme/theme-config';
import { frontDoorSectionHeadingSx } from './front-door-heading-sx';
import { frontDoorMutedLineSx, frontDoorTextLinkSx } from './front-door-section-sx';

type ClimbBetaSectionProps = {
  relatedContent: Promise<FrontDoorRelatedContent>;
  /** The page the reader is on, which the browser app opens. See `ClimbFrontDoor`. */
  handoffPath: string;
  boardName: string;
  climbUuid: string;
};

const hostedSx = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: `${themeTokens.spacing[2]}px`,
  mb: `${themeTokens.spacing[4]}px`,
};

const hostedHeadingSx = { m: 0, fontWeight: themeTokens.typography.fontWeight.semibold };

/** The beta section while the backend's answer streams in. */
export function ClimbBetaLoading({ heading, message }: { heading: string; message: string }) {
  return (
    <Box component="section" data-climb-section="beta" aria-busy={true}>
      <Typography variant="h5" component="h2" sx={frontDoorSectionHeadingSx}>
        {heading}
      </Typography>
      <Typography component="p" variant="body2" role="status" sx={frontDoorMutedLineSx}>
        {message}
      </Typography>
    </Box>
  );
}

/**
 * Videos posted to Boardsesh, watched right here. This page is handed to every visitor, so the
 * server renders a count, a button and one link into the app: every video link is signed and
 * opens the whole video, so posters and links are fetched in the browser after the press and
 * never sit in this HTML (`ClimbVideosDisclosure`).
 */
async function HostedVideos({
  count,
  handoffPath,
  boardName,
  climbUuid,
}: Omit<ClimbBetaSectionProps, 'relatedContent'> & { count: number }) {
  const { t, locale } = await getServerTranslation('climbs');
  return (
    <Box sx={hostedSx} data-climb-section="hosted-videos">
      <Typography variant="subtitle1" component="h3" sx={hostedHeadingSx}>
        {t('videos.heading', { count })}
      </Typography>
      <I18nProvider locale={locale} namespaces={['climbs']} resourceKeys={{ climbs: ['videos'] }}>
        <ClimbVideosDisclosure boardName={boardName} climbUuid={climbUuid} count={count} />
      </I18nProvider>
      <MuiLink href={buildAppHandoffUrl(handoffPath)} sx={frontDoorTextLinkSx}>
        {t('videos.openInApp')}
      </MuiLink>
    </Box>
  );
}

/** The climb page's beta: videos posted here first, then Instagram and TikTok links. */
export default async function ClimbBetaSection({
  relatedContent,
  handoffPath,
  boardName,
  climbUuid,
}: ClimbBetaSectionProps) {
  const { betaLinks, hostedVideos } = await relatedContent;
  const { t } = await getServerTranslation('climbs');
  // Nothing for a count of 0 or one that didn't load: the section never promises videos it can't show.
  const hostedCount = hostedVideos?.status === 'loaded' ? hostedVideos.count : 0;
  // A count that didn't load may hide videos, so the page can't say nobody filmed it. Absent is a fixture's 0.
  const isHostedUnknown = hostedVideos?.status === 'unavailable';
  // The heading's count names the links only, so it is used only when they are every bit of beta there is.
  const hasEveryLink = betaLinks.status === 'loaded' && !betaLinks.hasMore && betaLinks.items.length > 0;
  const areLinksAllTheBeta = hasEveryLink && hostedCount === 0 && !isHostedUnknown;
  const hosted =
    hostedCount > 0 ? (
      <HostedVideos count={hostedCount} handoffPath={handoffPath} boardName={boardName} climbUuid={climbUuid} />
    ) : null;
  const renderBetaLinks = () => {
    if (betaLinks.status === 'unavailable' || (betaLinks.items.length === 0 && isHostedUnknown)) {
      return (
        <Typography variant="body2" component="p" sx={frontDoorMutedLineSx}>
          {t('frontDoor.beta.unavailable')}
        </Typography>
      );
    }
    if (betaLinks.items.length > 0) {
      return (
        <>
          <PublicClimbBetaList links={betaLinks.items} />
          {betaLinks.hasMore ? (
            <MuiLink href={buildAppHandoffUrl(handoffPath)} sx={frontDoorTextLinkSx}>
              {t('frontDoor.cta.openInBrowser')}
            </MuiLink>
          ) : null}
        </>
      );
    }
    return hosted ? null : (
      <Typography variant="body2" component="p" sx={frontDoorMutedLineSx}>
        {t('frontDoor.beta.empty')}
      </Typography>
    );
  };
  return (
    <Box component="section" data-climb-section="beta" aria-busy={false}>
      <Typography variant="h5" component="h2" sx={frontDoorSectionHeadingSx}>
        {areLinksAllTheBeta
          ? t('frontDoor.beta.headingCount', { count: betaLinks.items.length })
          : t('frontDoor.beta.heading')}
      </Typography>
      {hosted}
      {/* Three states, not two. `frontDoor.beta.empty` says nobody has filmed
          this climb, which is a claim about the climb — it may only be
          rendered when the backend answered both the links and the video
          count. This section has no client-side query to recover it, so the
          degraded copy asks for the one thing that does. */}
      {renderBetaLinks()}
    </Box>
  );
}

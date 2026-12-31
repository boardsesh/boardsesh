import React from 'react';
import type { Metadata } from 'next';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import ClimbVideoWatch from '@/app/components/climb-videos/climb-video-watch';
import FrontDoorInstall from '@/app/components/climb-front-door/front-door-install';
import { frontDoorTitleSx } from '@/app/components/climb-front-door/front-door-heading-sx';
import I18nProvider from '@/app/components/providers/i18n-provider';
import { getServerTranslation } from '@/app/lib/i18n/server';
import { createNoIndexMetadata } from '@/app/lib/seo/metadata';
import { getStoreButtonLabels } from '@/app/lib/store-button-labels.server';
import { themeTokens } from '@/app/theme/theme-config';

// The document reads the request's locale; middleware.ts keeps every answer out of shared caches.
export const dynamic = 'force-dynamic';

/** No `path`: the address holds the video, and a canonical without it would name a page that isn't this one. */
export async function generateMetadata(): Promise<Metadata> {
  const { t, locale } = await getServerTranslation('climbs');
  return createNoIndexMetadata({
    title: t('videos.watchPage.metaTitle'),
    description: t('videos.watchPage.metaDescription'),
    locale,
  });
}

const pageSx = {
  width: '100%',
  maxWidth: 520,
  mx: 'auto',
  px: 'var(--page-gutter)',
  py: `${themeTokens.spacing[8]}px`,
  display: 'flex',
  flexDirection: 'column',
  gap: `${themeTokens.spacing[6]}px`,
};

/**
 * `www.boardsesh.com/video?id=<uuid>`, the share link for one climb video. iPhones with the app
 * open it there (universal links claim `/video`); everyone else watches it here, signed in or not.
 *
 * The HTML is the same for every id and every visitor: no video is read on the server, because
 * each of its links is signed and opens the whole video. The island reads the id in the browser
 * and asks for the video there (`ClimbVideoWatch`).
 */
export default async function ClimbVideoPage() {
  const [{ t, locale }, storeButtonLabels] = await Promise.all([
    getServerTranslation('climbs'),
    getStoreButtonLabels(),
  ]);
  return (
    <Box component="main" sx={pageSx}>
      <Typography variant="h4" component="h1" sx={{ ...frontDoorTitleSx, m: 0 }}>
        {t('videos.watchPage.heading')}
      </Typography>
      <I18nProvider locale={locale} namespaces={['climbs']} resourceKeys={{ climbs: ['videos'] }}>
        <ClimbVideoWatch />
      </I18nProvider>
      <FrontDoorInstall
        placement="video-watch"
        helperText={t('videos.watchPage.installHelper')}
        labels={storeButtonLabels}
      />
    </Box>
  );
}

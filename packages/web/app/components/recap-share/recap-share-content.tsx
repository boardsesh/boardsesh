import React from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import LocaleLink from '@/app/components/i18n/locale-link';
import StoreInstallButtons, { type StoreButtonLabels } from '@/app/components/marketing/store-install-buttons';
import {
  desktopBlockSx,
  heroCtaBlockSx,
  MobileInstallBlock,
} from '@/app/components/climb-front-door/front-door-cta-parts';
import { frontDoorTitleSx } from '@/app/components/climb-front-door/front-door-heading-sx';
import { NATIVE_APP_SCHEME } from '@/app/lib/native-app-link';
import type { RecapShareCopy } from '@/app/lib/profile-recap-share/recap-share-copy';
import { themeTokens } from '@/app/theme/theme-config';

/** The store links' `campaign` (utm_campaign), so installs from a shared month read apart. */
export const RECAP_SHARE_STORE_CAMPAIGN = 'recap_share';

type RecapShareContentProps = {
  userId: string;
  copy: RecapShareCopy;
  /** The card's URL, the same one `og:image` names; null when this deployment has no public backend. */
  imageUrl: string | null;
  /** Link the climber's name to their profile: only when that page is public. */
  profilePublic: boolean;
  storeLabels: StoreButtonLabels;
  /** "Already have Boardsesh?" and "Open in the app", already translated. */
  haveAppLabel: string;
  openAppLabel: string;
  /** "See Marco's profile", already translated. */
  profileLinkLabel: string;
};

const containerSx = {
  maxWidth: 720,
  margin: '0 auto',
  padding: `${themeTokens.spacing[4]}px`,
  display: 'grid',
  gap: `${themeTokens.spacing[3]}px`,
};

const titleSx = { ...frontDoorTitleSx, fontSize: '1.75rem', margin: 0 };

const statsSx = { margin: 0, color: themeTokens.neutral[700] };

const imageSx = {
  display: 'block',
  width: '100%',
  height: 'auto',
  aspectRatio: '1200 / 630',
  borderRadius: `${themeTokens.borderRadius.lg}px`,
  backgroundColor: themeTokens.neutral[100],
};

const profileLinkSx = {
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: 44,
  justifySelf: 'start',
};

const desktopHelperSx = { color: 'var(--neutral-500)', mb: `${themeTokens.spacing[2]}px` };

const haveAppRowSx = {
  display: { xs: 'flex', md: 'none' },
  flexWrap: 'wrap' as const,
  alignItems: 'center',
  justifyContent: 'center',
  gap: `${themeTokens.spacing[1]}px`,
};

const haveAppTextSx = { color: 'var(--neutral-500)' };

const openAppSx = { minHeight: 44 };

/**
 * A climber's shared month (`/profile/{id}/recap/{month}`), as a visitor sees it:
 * the card the link unfurled with, the numbers on it in words, and one way to
 * get a month of their own.
 *
 * On a phone the primary action is this phone's store badge (`MobileInstallBlock`),
 * then a quiet "Already have Boardsesh?" row whose link opens the climber's profile
 * in the app by its scheme. A scheme link with no app behind it is an error page,
 * so it is never the first thing to tap, and the app has no recap screen yet,
 * which is also why www keeps these links out of the app's universal links. From
 * md the badges sit under a line saying what they are for.
 *
 * No hooks and no data: plain markup around the store islands, rendered per
 * request (middleware marks the page `no-store`).
 */
export default function RecapShareContent({
  userId,
  copy,
  imageUrl,
  profilePublic,
  storeLabels,
  haveAppLabel,
  openAppLabel,
  profileLinkLabel,
}: RecapShareContentProps) {
  return (
    <Box component="main" sx={containerSx}>
      <Typography variant="h1" sx={titleSx}>
        {copy.heading}
      </Typography>
      <Typography variant="body1" component="p" sx={statsSx}>
        {copy.stats}
      </Typography>

      {imageUrl ? (
        <Box
          component="img"
          src={imageUrl}
          alt={copy.imageAlt}
          width={1200}
          height={630}
          fetchPriority="high"
          referrerPolicy="no-referrer"
          sx={imageSx}
        />
      ) : null}

      {profilePublic ? (
        <MuiLink component={LocaleLink} href={`/profile/${userId}`} underline="hover" sx={profileLinkSx}>
          {profileLinkLabel}
        </MuiLink>
      ) : null}

      <Box sx={heroCtaBlockSx}>
        <MobileInstallBlock
          placement="recap-share"
          labels={storeLabels}
          helper={copy.ownRecap}
          campaign={RECAP_SHARE_STORE_CAMPAIGN}
        />
        <Box sx={haveAppRowSx}>
          <Typography variant="body2" sx={haveAppTextSx}>
            {haveAppLabel}
          </Typography>
          <Button component="a" href={`${NATIVE_APP_SCHEME}://profile/${userId}`} variant="text" sx={openAppSx}>
            {openAppLabel}
          </Button>
        </Box>
        <Box sx={desktopBlockSx}>
          <Typography variant="body2" sx={desktopHelperSx}>
            {copy.ownRecap}
          </Typography>
          <StoreInstallButtons
            placement="recap-share"
            labels={storeLabels}
            appearance="plain"
            align="start"
            sharedHtml
            campaign={RECAP_SHARE_STORE_CAMPAIGN}
          />
        </Box>
      </Box>
    </Box>
  );
}

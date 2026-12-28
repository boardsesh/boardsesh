'use client';

import React from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import OpenInNewOutlined from '@mui/icons-material/OpenInNewOutlined';
import { gymOpenInAppClicked, type GymPageQrMedium } from '@boardsesh/analytics';
import { buildNativeGymUrl } from '@/app/lib/native-app-link';
import { trackGymFunnelEventBeforeNavigation } from '@/app/lib/gym-funnel-analytics';
import { themeTokens } from '@/app/theme/theme-config';
import styles from './gym-page.module.css';

type GymOpenInAppProps = {
  gymUuid: string;
  /** The CANONICAL slug, the one `GymInstallCta` reports, so both taps share a breakdown. */
  gymSlug: string;
  /** The printed code this visit came off, parsed by the server, or `null`. */
  qrMedium: GymPageQrMedium | null;
  /** The board types the page lists, for the event. */
  boardTypes: readonly string[];
  /** Already translated by the server page. */
  lead: string;
  label: string;
};

/**
 * "Already have the app? Open in Boardsesh", under the gym page's store badges.
 *
 * A climber with the app who scans the gym's poster lands on this page: www
 * `/gym/*` stays in the browser on purpose (docs/analytics/gym-funnel-analytics.md),
 * and the page's other links are same-site, which iOS never hands to the app.
 * This link asks the phone for the app by its own scheme and opens the gym's page
 * there (`buildNativeGymUrl`).
 *
 * Not a `bse.sh/g/…` short link. Those open the app too, but a code only exists
 * once something asks the backend to make one (`POST /share-links`, a write with
 * a per-IP limit), and every public render asking from the web server's one
 * address would spend that limit for the whole site. Minting on tap instead
 * would follow the link only after a network round trip, and a browser need not
 * treat that late navigation as the tap that may open an app.
 *
 * Without the app the scheme opens nothing (iOS Safari says the address is
 * invalid), so it sits under the store badges as the secondary action and only
 * shows on touch-first screens (`.openInApp`). The server HTML is the same for
 * every visitor; CSS alone decides whether it shows.
 *
 * The click only starts the event and never calls `preventDefault`.
 */
export default function GymOpenInApp({ gymUuid, gymSlug, qrMedium, boardTypes, lead, label }: GymOpenInAppProps) {
  const handleClick = () => {
    void trackGymFunnelEventBeforeNavigation(gymOpenInAppClicked({ gymSlug, qrMedium, boardTypes }));
  };

  return (
    <Box className={styles.openInApp} sx={{ mt: 2 }} data-cta="gym-open-in-app">
      <Typography variant="body2" sx={{ mb: 1, color: themeTokens.neutral[700] }}>
        {lead}
      </Typography>
      <Button
        component="a"
        href={buildNativeGymUrl(gymUuid, qrMedium)}
        // A crawler has nothing to fetch at an app scheme.
        rel="nofollow"
        onClick={handleClick}
        variant="outlined"
        startIcon={<OpenInNewOutlined />}
        sx={{ textTransform: 'none', minHeight: 44 }}
      >
        {label}
      </Button>
    </Box>
  );
}

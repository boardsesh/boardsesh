import React from 'react';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import MuiLink from '@mui/material/Link';
import type { TFunction } from 'i18next';
import type { GymPagePickRow } from '@boardsesh/graphql/operations';
import LocaleLink from '@/app/components/i18n/locale-link';
import { themeTokens } from '@/app/theme/theme-config';
import { climberGymPicks, gymPickHref, type GymPagePick } from './gym-page-picks-logic';
import styles from './gym-page.module.css';

type GymPagePicksProps = {
  /** The page's `fetchGymPicks` read: every row the backend gave this viewer, `[]` when it failed. */
  rows: readonly GymPagePickRow[];
  /** The boards the page lists; a pick on any other board is not shown. */
  visibleBoardUuids: readonly string[];
  gymName: string;
  /** The page's own `kiosk` translator. */
  t: TFunction;
};

/**
 * "New here?" on the www gym page: the lists the gym's staff picked for climbers
 * new to the gym (docs/product/gym-picks.md), the same section the app shows
 * under the gym's name. A poster scan lands here, so this is where a newcomer
 * without the app first meets them.
 *
 * Server-rendered links to each list's public page, so the rows are in the
 * first HTML a phone or a crawler gets. Renders nothing when the read failed,
 * the gym has no picks, or the viewer is a regular here.
 *
 * Synchronous, with the rows and the translator handed in: the page's whole
 * tree renders in one pass (`renderToStaticMarkup` in its SSR tests).
 */
export default function GymPagePicks({ rows, visibleBoardUuids, gymName, t }: GymPagePicksProps) {
  const picks = climberGymPicks(rows, visibleBoardUuids, gymName);
  if (picks.length === 0) {
    return null;
  }

  const describePick = (pick: GymPagePick): string => {
    const parts = [pick.boardName, t('gymPage.picks.climbCount', { count: pick.climbCount })];
    if (pick.gradeBand) {
      const { low, high } = pick.gradeBand;
      parts.push(low === high ? low : t('gymPage.picks.gradeBand', { low, high }));
    }
    return parts.join(' · ');
  };

  return (
    <Box component="section" aria-labelledby="gym-picks-heading" className={styles.picks} sx={{ mb: 3 }}>
      <Typography
        id="gym-picks-heading"
        variant="subtitle1"
        component="h2"
        sx={{ fontWeight: themeTokens.typography.fontWeight.semibold, mb: 0.5 }}
      >
        {t('gymPage.picks.heading')}
      </Typography>
      <Typography variant="body2" sx={{ color: themeTokens.neutral[700] }}>
        {t('gymPage.picks.caption', { gymName })}
      </Typography>
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {/* One list can be picked for two boards, so the place in the order keys the row. */}
        {picks.map((pick, order) => (
          <Box component="li" key={`${order}:${pick.playlistUuid}`}>
            <MuiLink
              component={LocaleLink}
              href={gymPickHref(pick)}
              prefetch={false}
              underline="hover"
              sx={{
                color: 'var(--color-primary)',
                fontWeight: themeTokens.typography.fontWeight.semibold,
              }}
            >
              {pick.playlistName}
            </MuiLink>
            <Typography variant="body2" color="text.secondary">
              {describePick(pick)}
            </Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

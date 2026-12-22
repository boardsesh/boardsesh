'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import ArrowBackOutlined from '@mui/icons-material/ArrowBackOutlined';
import type { GymRowModel, Translate } from '@boardsesh/gym-finder';
import { themeTokens } from '@/app/theme/theme-config';
import { FinderRows } from './finder-list';

type FinderSpotListProps = {
  /** The cluster's gyms the filter still pins, as rows. */
  rows: readonly GymRowModel[];
  translate: Translate;
  selectedSlug: string | null;
  onBack: () => void;
  onOpen: (slug: string) => void;
  onHover: (slug: string | null) => void;
};

/** The panel's list for gyms that share one spot on the map: no zoom separates them. */
export default function FinderSpotList({
  rows,
  translate,
  selectedSlug,
  onBack,
  onOpen,
  onHover,
}: FinderSpotListProps) {
  const { t } = useTranslation('gyms');
  return (
    <Box>
      <Button startIcon={<ArrowBackOutlined />} onClick={onBack} sx={{ minHeight: 44, ml: -1 }}>
        {t('finder.back')}
      </Button>
      <Typography component="h2" variant="subtitle1" sx={{ fontWeight: themeTokens.typography.fontWeight.semibold }}>
        {t('finder.spot.title', { count: rows.length })}
      </Typography>
      <FinderRows rows={rows} translate={translate} selectedSlug={selectedSlug} onOpen={onOpen} onHover={onHover} />
    </Box>
  );
}

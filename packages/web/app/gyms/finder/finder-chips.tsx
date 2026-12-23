'use client';

import React from 'react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import { boardTypeLabel } from '@boardsesh/board-constants';
import LocaleLink from '@/app/components/i18n/locale-link';
import { filterChipSx } from '@/app/components/ui/filter-chip';
import SelectedCheck from '@/app/components/ui/selected-check';
import { useLocaleRouter } from '@/app/lib/i18n/use-locale-router';
import { FACET_BASE_PATHS, type DirectoryFacet } from '../directory-facets';

/** Chip order on the map (verdict §3): Kilter, Tension, MoonBoard. */
export const FINDER_CHIP_FACETS = ['kilter', 'tension', 'moonboard'] as const satisfies readonly DirectoryFacet[];

type FinderChipsProps = {
  facet: DirectoryFacet;
  /** Names the chip row for screen readers: "Board". */
  label: string;
};

/**
 * The board chips: real links to the facet pages, so they crawl. A click keeps
 * the map where it is by carrying the `#map=` hash into the soft navigation.
 * The chip of the page you are on links back to all gyms.
 */
export default function FinderChips({ facet, label }: FinderChipsProps) {
  const router = useLocaleRouter();
  return (
    <Box component="nav" aria-label={label} sx={{ display: 'flex', gap: 1, overflowX: 'auto', pb: 0.5 }}>
      {FINDER_CHIP_FACETS.map((chipFacet) => {
        const selected = chipFacet === facet;
        const href = selected ? FACET_BASE_PATHS.all : FACET_BASE_PATHS[chipFacet];
        return (
          <Chip
            key={chipFacet}
            clickable
            component={LocaleLink}
            href={href}
            prefetch={false}
            onClick={(event: React.MouseEvent<HTMLAnchorElement>) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
                return;
              }
              event.preventDefault();
              router.push(`${href}${window.location.hash}`, { scroll: false });
            }}
            aria-current={selected ? 'true' : undefined}
            icon={selected ? <SelectedCheck /> : undefined}
            label={boardTypeLabel(chipFacet)}
            variant="outlined"
            sx={{ ...filterChipSx({ selected }), flex: 'none' }}
          />
        );
      })}
    </Box>
  );
}

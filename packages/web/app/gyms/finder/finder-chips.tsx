'use client';

import React, { useState } from 'react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import ListItemIcon from '@mui/material/ListItemIcon';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import CheckRounded from '@mui/icons-material/CheckRounded';
import { boardTypeLabel } from '@boardsesh/board-constants';
import type { BoardName } from '@boardsesh/shared-schema';
import LocaleLink from '@/app/components/i18n/locale-link';
import { filterChipSx } from '@/app/components/ui/filter-chip';
import SelectedCheck from '@/app/components/ui/selected-check';
import { FACET_BASE_PATHS, type DirectoryFacet } from '../directory-facets';
import { isPlainClick } from './finder-render';

/** Chip order on the map (verdict §3): Kilter, Tension, MoonBoard. */
export const FINDER_CHIP_FACETS = ['kilter', 'tension', 'moonboard'] as const satisfies readonly DirectoryFacet[];

type FinderChipsProps = {
  /** Names the chip row for screen readers: "Board". */
  label: string;
  /** Board types picked in the map's filter. */
  boardTypes: readonly string[];
  /** The long-tail types behind More: catalogue order, ones this visitor may see. */
  moreTypes: readonly BoardName[];
  /** "Filters", or "Filters · 2" with filters on. */
  filtersLabel: string;
  activeFilterCount: number;
  filtersOpen: boolean;
  moreLabel: string;
  onOpenFilters: () => void;
  onToggleBoardType: (boardType: BoardName) => void;
  /** The Filters chip, where focus goes back when the view closes. */
  filtersChipRef?: React.Ref<HTMLDivElement>;
};

/**
 * The chip row (verdict §3): Filters with its count, Kilter, Tension and
 * MoonBoard, then More for the other board types. No counts on the chips.
 *
 * The board chips stay real links to the facet pages, so they crawl and open
 * in a new tab; a plain click toggles the board in the map's filter instead,
 * as the app's chips do, so the map stays where it is. Chips are not pinnable
 * on the web yet.
 */
export default function FinderChips({
  label,
  boardTypes,
  moreTypes,
  filtersLabel,
  activeFilterCount,
  filtersOpen,
  moreLabel,
  onOpenFilters,
  onToggleBoardType,
  filtersChipRef,
}: FinderChipsProps) {
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const pickedInMore = moreTypes.filter((boardType) => boardTypes.includes(boardType));
  const moreSelected = pickedInMore.length > 0;

  return (
    <Box component="nav" aria-label={label} sx={{ display: 'flex', gap: 1, overflowX: 'auto', pb: 0.5 }}>
      <Chip
        ref={filtersChipRef}
        clickable
        onClick={onOpenFilters}
        aria-expanded={filtersOpen}
        aria-controls="gym-finder-body"
        icon={<TuneOutlined aria-hidden="true" />}
        label={filtersLabel}
        variant="outlined"
        sx={{ ...filterChipSx({ selected: activeFilterCount > 0 }), flex: 'none' }}
      />
      {FINDER_CHIP_FACETS.map((chipFacet) => {
        const selected = boardTypes.includes(chipFacet);
        const toggle = () => onToggleBoardType(chipFacet);
        return (
          <Chip
            key={chipFacet}
            clickable
            component={LocaleLink}
            href={selected ? FACET_BASE_PATHS.all : FACET_BASE_PATHS[chipFacet]}
            prefetch={false}
            role="button"
            aria-pressed={selected}
            onClick={(event: React.MouseEvent<HTMLAnchorElement>) => {
              if (isPlainClick(event)) {
                event.preventDefault();
                toggle();
              }
            }}
            onKeyDown={(event: React.KeyboardEvent<HTMLAnchorElement>) => {
              // A link answers Enter by itself; as a toggle it answers Space too.
              if (event.key === ' ') {
                event.preventDefault();
                toggle();
              }
            }}
            icon={selected ? <SelectedCheck /> : undefined}
            label={boardTypeLabel(chipFacet)}
            variant="outlined"
            sx={{ ...filterChipSx({ selected }), flex: 'none' }}
          />
        );
      })}
      {moreTypes.length > 0 ? (
        <>
          <Chip
            clickable
            onClick={(event: React.MouseEvent<HTMLElement>) => setMoreAnchor(event.currentTarget)}
            aria-haspopup="menu"
            aria-expanded={moreAnchor !== null}
            icon={moreSelected ? <SelectedCheck /> : undefined}
            label={
              <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                {/* One type picked from More names it, as a menu chip names its value. */}
                {pickedInMore.length === 1 ? boardTypeLabel(pickedInMore[0]) : moreLabel}
                <ExpandMoreOutlined aria-hidden="true" fontSize="small" />
              </Box>
            }
            variant="outlined"
            sx={{ ...filterChipSx({ selected: moreSelected }), flex: 'none' }}
          />
          <Menu anchorEl={moreAnchor} open={moreAnchor !== null} onClose={() => setMoreAnchor(null)}>
            {moreTypes.map((boardType) => {
              const checked = boardTypes.includes(boardType);
              return (
                <MenuItem
                  key={boardType}
                  role="menuitemcheckbox"
                  aria-checked={checked}
                  onClick={() => {
                    setMoreAnchor(null);
                    onToggleBoardType(boardType);
                  }}
                  sx={{ minHeight: 44 }}
                >
                  <ListItemIcon>{checked ? <CheckRounded aria-hidden="true" fontSize="small" /> : null}</ListItemIcon>
                  {boardTypeLabel(boardType)}
                </MenuItem>
              );
            })}
          </Menu>
        </>
      ) : null}
    </Box>
  );
}

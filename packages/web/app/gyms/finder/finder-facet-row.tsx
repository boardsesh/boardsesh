'use client';

import React from 'react';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import CheckRounded from '@mui/icons-material/CheckRounded';
import { themeTokens } from '@/app/theme/theme-config';

type FinderFacetRowProps = {
  label: string;
  /** Gyms in view this option would show. Zero dims the row; it stays clickable to undo a pick. */
  count: number;
  /** Formats the count for the page's locale ("1,234", "1.234"). */
  formatCount: (count: number) => string;
  selected: boolean;
  onToggle: () => void;
};

/** One option in the Filters view: its name, the gyms it would show, a ✓ when picked. */
export function FinderFacetRow({ label, count, formatCount, selected, onToggle }: FinderFacetRowProps) {
  return (
    <ButtonBase
      role="checkbox"
      aria-checked={selected}
      onClick={onToggle}
      sx={{
        display: 'flex',
        width: '100%',
        gap: 1,
        minHeight: 44,
        px: 1,
        justifyContent: 'flex-start',
        textAlign: 'left',
        borderRadius: `${themeTokens.borderRadius.md}px`,
        opacity: count === 0 && !selected ? 0.5 : 1,
        '&:hover': { backgroundColor: 'var(--semantic-hover)' },
      }}
    >
      <Typography component="span" sx={{ flex: 1, minWidth: 0 }}>
        {label}
      </Typography>
      <Typography component="span" color="text.secondary">
        {formatCount(count)}
      </Typography>
      <Box component="span" sx={{ display: 'inline-flex', width: 20, color: 'primary.main' }}>
        {selected ? <CheckRounded aria-hidden="true" fontSize="small" /> : null}
      </Box>
    </ButtonBase>
  );
}

type FinderSwitchRowProps = {
  label: string;
  /** Under the label: "12 gyms", "3 home walls". */
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
};

/** A switch with its label and an optional count under it; the whole row is the label. */
export function FinderSwitchRow({ label, description, checked, onChange }: FinderSwitchRowProps) {
  return (
    <Box
      component="label"
      sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 44, px: 1, cursor: 'pointer' }}
    >
      <Box component="span" sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="span" sx={{ display: 'block' }}>
          {label}
        </Typography>
        {description ? (
          <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
            {description}
          </Typography>
        ) : null}
      </Box>
      <Switch checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </Box>
  );
}

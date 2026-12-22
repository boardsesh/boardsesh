'use client';

import React from 'react';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import CloseOutlined from '@mui/icons-material/CloseOutlined';
import PlaceOutlined from '@mui/icons-material/PlaceOutlined';
import { placeSuggestionLabel } from '@boardsesh/gym-filters';
import type { FinderGym, GymRowModel, SearchSuggestion, Translate } from '@boardsesh/gym-finder';
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import { themeTokens } from '@/app/theme/theme-config';
import FinderRowView from './finder-row';
import { isPlainClick, rowViewProps } from './finder-render';

type FinderSearchFieldProps = {
  value: string;
  placeholder: string;
  clearLabel: string;
  onChange: (value: string) => void;
  onFocus: () => void;
  onEnter: () => void;
};

/** The one search field: gyms by name from the snapshot, towns from the server (verdict §2.3). */
export function FinderSearchField({
  value,
  placeholder,
  clearLabel,
  onChange,
  onFocus,
  onEnter,
}: FinderSearchFieldProps) {
  return (
    <TextField
      fullWidth
      size="small"
      type="search"
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      onFocus={onFocus}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          onEnter();
        } else if (event.key === 'Escape' && value) {
          event.preventDefault();
          onChange('');
        }
      }}
      slotProps={{
        htmlInput: { 'aria-label': placeholder, enterKeyHint: 'search', 'aria-controls': 'gym-finder-body' },
        input: {
          sx: { minHeight: 44, borderRadius: `${themeTokens.borderRadius.full}px` },
          startAdornment: (
            <InputAdornment position="start">
              <SearchOutlined aria-hidden="true" />
            </InputAdornment>
          ),
          endAdornment: value ? (
            <InputAdornment position="end">
              <IconButton
                aria-label={clearLabel}
                onClick={() => onChange('')}
                edge="end"
                sx={{ width: 36, height: 36 }}
              >
                <CloseOutlined fontSize="small" />
              </IconButton>
            </InputAdornment>
          ) : null,
        },
      }}
      sx={{ '& input[type=search]::-webkit-search-cancel-button': { display: 'none' } }}
    />
  );
}

type FinderSuggestionsProps = {
  suggestions: readonly SearchSuggestion<FinderGym>[];
  rowFor: (gym: FinderGym) => GymRowModel;
  translate: Translate;
  onGym: (gym: FinderGym) => void;
  onPlace: (place: PlaceSuggestion) => void;
};

/** Up to 5 gyms and 4 towns, best first. */
export function FinderSuggestions({ suggestions, rowFor, translate, onGym, onPlace }: FinderSuggestionsProps) {
  return (
    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {suggestions.map((suggestion) => (
        <li key={suggestion.key}>
          {suggestion.kind === 'gym' ? (
            <FinderRowView
              {...rowViewProps(rowFor(suggestion.gym), translate)}
              onClick={(event) => {
                if (isPlainClick(event)) {
                  event.preventDefault();
                  onGym(suggestion.gym);
                }
              }}
            />
          ) : (
            <ButtonBase
              onClick={() => onPlace(suggestion.place)}
              sx={{
                display: 'flex',
                width: '100%',
                justifyContent: 'flex-start',
                textAlign: 'left',
                gap: 1.5,
                minHeight: 44,
                px: 1,
                py: 1.25,
                borderRadius: `${themeTokens.borderRadius.lg}px`,
                '&:hover': { backgroundColor: 'var(--semantic-hover)' },
              }}
            >
              <PlaceOutlined aria-hidden="true" sx={{ color: 'text.secondary', width: 32 }} />
              <Typography component="span" sx={{ minWidth: 0 }}>
                {placeSuggestionLabel(suggestion.place)}
              </Typography>
            </ButtonBase>
          )}
        </li>
      ))}
    </Box>
  );
}

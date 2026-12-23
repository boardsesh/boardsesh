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
  /** Focus left the field; `stayedInPanel` when it moved to a control in the panel (Tab to a row). */
  onBlur?: (stayedInPanel: boolean) => void;
  onEnter: () => void;
  inputRef?: React.Ref<HTMLInputElement>;
};

/** The one search field: gyms by name from the snapshot, towns from the server (verdict §2.3). */
export function FinderSearchField({
  value,
  placeholder,
  clearLabel,
  onChange,
  onFocus,
  onBlur,
  onEnter,
  inputRef,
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
      onBlur={(event) => {
        const panel = event.currentTarget.closest('[data-finder-panel]');
        const next = event.relatedTarget;
        onBlur?.(next instanceof Node && panel !== null && panel.contains(next));
      }}
      inputRef={inputRef}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          onEnter();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          if (value) {
            onChange('');
          } else {
            event.currentTarget.querySelector('input')?.blur();
          }
        }
      }}
      slotProps={{
        htmlInput: {
          'aria-label': placeholder,
          enterKeyHint: 'search',
          'aria-controls': 'gym-finder-body',
          // A click into the field that kept focus after Enter opened a card starts a new search too.
          onClick: onFocus,
        },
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
                sx={{ width: 44, height: 44 }}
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

/** The return-key glyph, as the app draws it on the row Enter opens. */
const ENTER_GLYPH = '\u23CE';

/** Decorative: Enter's action is the field's own (`enterAction`), not this mark's. */
function EnterMark() {
  return (
    <Box
      component="kbd"
      aria-hidden="true"
      sx={{
        flex: 'none',
        alignSelf: 'center',
        px: 0.75,
        border: '1px solid var(--border-subtle)',
        borderRadius: `${themeTokens.borderRadius.sm}px`,
        color: 'text.secondary',
        fontFamily: 'inherit',
        fontSize: themeTokens.typography.fontSize.xs,
        lineHeight: 1.5,
      }}
    >
      {ENTER_GLYPH}
    </Box>
  );
}

/** Up to 5 gyms and 4 towns, best first. Row 1 carries ⏎: Enter opens it. */
export function FinderSuggestions({ suggestions, rowFor, translate, onGym, onPlace }: FinderSuggestionsProps) {
  return (
    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {suggestions.map((suggestion, index) => (
        <li key={suggestion.key}>
          {suggestion.kind === 'gym' ? (
            <FinderRowView
              {...rowViewProps(rowFor(suggestion.gym), translate)}
              trailing={index === 0 ? <EnterMark /> : undefined}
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
              <Typography component="span" sx={{ flex: 1, minWidth: 0 }}>
                {placeSuggestionLabel(suggestion.place)}
              </Typography>
              {index === 0 ? <EnterMark /> : null}
            </ButtonBase>
          )}
        </li>
      ))}
    </Box>
  );
}

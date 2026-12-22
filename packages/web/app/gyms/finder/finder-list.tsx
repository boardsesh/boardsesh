'use client';

import React from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Skeleton from '@mui/material/Skeleton';
import Typography from '@mui/material/Typography';
import {
  GYM_FINDER_COPY,
  copy,
  renderCopy,
  type FinderAction,
  type FinderMessage,
  type FinderStateKey,
  type GymFinderCopyKey,
  type GymRowModel,
  type Translate,
} from '@boardsesh/gym-finder';
import LocaleLink from '@/app/components/i18n/locale-link';
import { themeTokens } from '@/app/theme/theme-config';
import FinderRowView from './finder-row';
import { isPlainClick, rowViewProps } from './finder-render';

/** What each state action does on the web. `openSettings` has no web meaning and is left out. */
export type FinderActionHandlers = {
  retry: () => void;
  allowLocation: () => void;
  goToNearest: () => void;
  retrySearch: () => void;
  /** Links, so they work without JavaScript state and open in a new tab. */
  addGymHref: string;
  clearFiltersHref: string;
  searchAllHref: string;
};

const ACTION_COPY: Readonly<Record<Exclude<FinderAction, 'openSettings'>, GymFinderCopyKey>> = {
  retry: GYM_FINDER_COPY.action.retry,
  retrySearch: GYM_FINDER_COPY.action.retry,
  allowLocation: GYM_FINDER_COPY.action.allow,
  goToNearest: GYM_FINDER_COPY.action.goThere,
  addGym: GYM_FINDER_COPY.action.addGym,
  clearFilters: GYM_FINDER_COPY.action.clearFilters,
  searchAllListings: GYM_FINDER_COPY.action.searchAllListings,
};

function ActionButton({
  action,
  handlers,
  translate,
  primary,
}: {
  action: Exclude<FinderAction, 'openSettings'>;
  handlers: FinderActionHandlers;
  translate: Translate;
  primary: boolean;
}) {
  const label = renderCopy(copy(ACTION_COPY[action]), translate);
  const variant = primary ? 'contained' : 'outlined';
  const sx = { minHeight: 44 };
  switch (action) {
    case 'addGym':
      return (
        <Button component={LocaleLink} href={handlers.addGymHref} variant={variant} sx={sx}>
          {label}
        </Button>
      );
    case 'clearFilters':
      return (
        <Button component={LocaleLink} href={handlers.clearFiltersHref} variant={variant} sx={sx}>
          {label}
        </Button>
      );
    case 'searchAllListings':
      return (
        <Button component={LocaleLink} href={handlers.searchAllHref} variant={variant} sx={sx}>
          {label}
        </Button>
      );
    default:
      return (
        <Button onClick={handlers[action]} variant={variant} sx={sx}>
          {label}
        </Button>
      );
  }
}

/** A state from `resolveFinderState`: title, body and its actions, primary last (trailing). */
export function FinderMessageView<Key extends FinderStateKey>({
  message,
  handlers,
  translate,
  dense = false,
}: {
  message: FinderMessage<Key>;
  handlers: FinderActionHandlers;
  translate: Translate;
  dense?: boolean;
}) {
  if (message.key === 'loading') {
    return (
      <Box role="status" aria-live="polite" sx={{ py: 1 }}>
        <Box component="span" sx={visuallyHidden}>
          {message.title ? renderCopy(message.title, translate) : null}
        </Box>
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} variant="rounded" height={56} sx={{ mb: 1 }} />
        ))}
      </Box>
    );
  }
  const actions = message.actions.filter(
    (action): action is Exclude<FinderAction, 'openSettings'> => action !== 'openSettings',
  );
  return (
    <Box role="status" sx={{ py: dense ? 0.5 : 1.5 }}>
      {message.title && (
        <Typography
          variant={dense ? 'body2' : 'subtitle1'}
          sx={{ fontWeight: themeTokens.typography.fontWeight.semibold }}
        >
          {renderCopy(message.title, translate)}
        </Typography>
      )}
      {message.body && (
        <Typography variant="body2" color="text.secondary">
          {renderCopy(message.body, translate)}
        </Typography>
      )}
      {actions.length > 0 && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, justifyContent: 'flex-end', mt: 1 }}>
          {actions.map((action, index) => (
            <ActionButton
              key={action}
              action={action}
              handlers={handlers}
              translate={translate}
              primary={index === actions.length - 1}
            />
          ))}
        </Box>
      )}
    </Box>
  );
}

/** The gym rows. A plain click opens the place card; the link still works for a new tab. */
export function FinderRows({
  rows,
  translate,
  selectedSlug,
  onOpen,
  onHover,
}: {
  rows: readonly GymRowModel[];
  translate: Translate;
  selectedSlug: string | null;
  onOpen: (slug: string) => void;
  onHover: (slug: string | null) => void;
}) {
  return (
    <Box component="ul" data-finder-rows="" sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {rows.map((row) => (
        <li key={row.key}>
          <FinderRowView
            {...rowViewProps(row, translate)}
            selected={row.key === selectedSlug}
            onClick={(event) => {
              if (isPlainClick(event)) {
                event.preventDefault();
                onOpen(row.key);
              }
            }}
            onPointerEnter={() => onHover(row.key)}
            onPointerLeave={() => onHover(null)}
          />
        </li>
      ))}
    </Box>
  );
}

const visuallyHidden = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
} as const;

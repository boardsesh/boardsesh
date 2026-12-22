'use client';

import React from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import CloseOutlined from '@mui/icons-material/CloseOutlined';
import ChevronRightOutlined from '@mui/icons-material/ChevronRightOutlined';
import {
  GYM_FINDER_COPY,
  copy,
  directionsUrl,
  renderCopy,
  renderSegments,
  type GymCardModel,
  type Translate,
} from '@boardsesh/gym-finder';
import LocaleLink from '@/app/components/i18n/locale-link';
import { themeTokens } from '@/app/theme/theme-config';
import FinderBadge from './finder-badge';
import { boardLineText } from './finder-render';

type FinderPlaceCardProps = {
  model: GymCardModel;
  translate: Translate;
  /** The gym page claim, through sign-in for a signed-out visitor. */
  claimHref: string;
  closeLabel: string;
  onClose: () => void;
};

const semibold = themeTokens.typography.fontWeight.semibold;

/**
 * The place card (verdict §3, E1), in the panel where the list was:
 *
 *   EustonWall Climbing Centre                                 (✕)
 *   2.3 km · Regents Place, London
 *   Run by the gym                     [ Directions ]  [ See gym ]
 *   Boards (2)
 *     Kilter Original 12×12
 *     From the gym's public board listing
 *   Website  eustonwall.co.uk
 *   Run this gym? Claim it                                       ›
 *
 * No [Use] on the web (there is no climbing UI here), and never hours.
 */
export default function FinderPlaceCard({ model, translate, claimHref, closeLabel, onClose }: FinderPlaceCardProps) {
  const subtitle = renderSegments(model.subtitle, translate);
  const headingId = `gym-finder-card-${model.key}`;
  return (
    <Box component="article" aria-labelledby={headingId} sx={{ pt: 1 }}>
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
        <FinderBadge letters={model.letters} family={model.family} logoUrl={model.logoUrl} size={48} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography id={headingId} component="h2" variant="h6" sx={{ fontWeight: semibold }}>
            {model.name}
          </Typography>
          {subtitle && (
            <Typography variant="body2" color="text.secondary">
              {subtitle}
            </Typography>
          )}
        </Box>
        <IconButton aria-label={closeLabel} onClick={onClose} sx={{ width: 44, height: 44, mt: -0.5 }}>
          <CloseOutlined />
        </IconButton>
      </Box>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mt: 1.5 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 120 }}>
          {model.listing ? renderCopy(model.listing, translate) : null}
        </Typography>
        {model.directionsTo && (
          <Button
            variant="outlined"
            href={directionsUrl('web', model.directionsTo, model.name)}
            target="_blank"
            rel="noopener noreferrer"
            sx={{ minHeight: 44 }}
          >
            {renderCopy(copy(GYM_FINDER_COPY.action.directions), translate)}
          </Button>
        )}
        <Button variant="contained" component={LocaleLink} href={`/gym/${model.key}`} sx={{ minHeight: 44 }}>
          {renderCopy(copy(GYM_FINDER_COPY.action.seeGym), translate)}
        </Button>
      </Box>
      {model.approximateNotice && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {renderCopy(model.approximateNotice, translate)}
        </Typography>
      )}

      <Typography component="h3" variant="subtitle2" sx={{ fontWeight: semibold, mt: 2.5, mb: 0.5 }}>
        {renderCopy(model.boardsHeading, translate)}
      </Typography>
      {model.boardsNotice && (
        <Typography variant="body2" color="text.secondary">
          {renderCopy(model.boardsNotice, translate)}
        </Typography>
      )}
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {model.boards.map((board) => (
          <Box component="li" key={board.key} sx={{ py: 0.75 }}>
            <Typography variant="body2">{boardLineText(board.line, translate)}</Typography>
            <Typography variant="body2" color="text.secondary">
              {renderCopy(board.provenance, translate)}
            </Typography>
          </Box>
        ))}
      </Box>

      {model.website && (
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {renderCopy(copy(GYM_FINDER_COPY.card.website), translate)}
          </Typography>
          {/* A 44 px tall target, the label still wrapping or trimming on a narrow card. */}
          <MuiLink
            href={model.website.url}
            target="_blank"
            rel="noopener noreferrer ugc"
            sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, minWidth: 44, overflowWrap: 'anywhere' }}
          >
            {model.website.label}
          </MuiLink>
        </Box>
      )}

      {model.claim && (
        <MuiLink
          component={LocaleLink}
          href={claimHref}
          underline="none"
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            minHeight: 44,
            mt: 2,
            color: 'var(--color-primary)',
          }}
        >
          {renderCopy(model.claim, translate)}
          <ChevronRightOutlined aria-hidden="true" />
        </MuiLink>
      )}
    </Box>
  );
}

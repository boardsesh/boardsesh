import React from 'react';
import Box from '@mui/material/Box';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import type { MapPinFamily } from '@boardsesh/velvet-tokens';
import LocaleLink from '@/app/components/i18n/locale-link';
import { themeTokens } from '@/app/theme/theme-config';
import FinderBadge from './finder-badge';

export type FinderRowViewProps = {
  /** The gym page. The row is a real link, so it crawls and opens in a new tab. */
  href: string;
  name: string;
  letters: string;
  family: MapPinFamily;
  logoUrl?: string | null;
  /** "2.3 km"; null hides it (no origin, or the server render). */
  distance?: string | null;
  /** At most two board lines, then "+3 more boards". */
  lines: string[];
  /** "Regents Place, London · Run by the gym", or "Home wall". */
  footer?: string | null;
  /** Drawn after the distance: the search list's ⏎ on the row Enter opens. */
  trailing?: React.ReactNode;
  selected?: boolean;
  onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
};

/**
 * One gym in the finder's list (verdict §3), identical in the server-rendered
 * "Newly listed" list and the client "In this area" list:
 *
 *   (KT)  EustonWall Climbing Centre            2.3 km
 *         Kilter Original 12×12
 *         Tension · setup not confirmed
 *         Regents Place, London · Run by the gym
 *
 * No hooks, so a server component can render it; the client list adds the
 * handlers. No accessory: edit and claim live on the gym page.
 */
export default function FinderRowView({
  href,
  name,
  letters,
  family,
  logoUrl,
  distance,
  lines,
  footer,
  trailing,
  selected = false,
  onClick,
  onPointerEnter,
  onPointerLeave,
}: FinderRowViewProps) {
  return (
    <MuiLink
      component={LocaleLink}
      href={href}
      prefetch={false}
      underline="none"
      color="inherit"
      onClick={onClick}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      aria-current={selected ? 'true' : undefined}
      sx={{
        display: 'flex',
        gap: 1.5,
        alignItems: 'flex-start',
        minHeight: 44,
        px: 1,
        py: 1.25,
        mx: -1,
        borderRadius: `${themeTokens.borderRadius.lg}px`,
        backgroundColor: selected ? 'var(--semantic-selected-row)' : 'transparent',
        '&:hover': { backgroundColor: selected ? 'var(--semantic-selected-row)' : 'var(--semantic-hover)' },
        '&:focus-visible': { outline: '2px solid var(--color-primary)', outlineOffset: -2 },
      }}
    >
      <FinderBadge letters={letters} family={family} logoUrl={logoUrl} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1 }}>
          <Typography component="span" sx={{ fontWeight: themeTokens.typography.fontWeight.semibold, minWidth: 0 }}>
            {name}
          </Typography>
          {distance ? (
            <Typography component="span" variant="body2" color="text.secondary" sx={{ flex: 'none' }}>
              {distance}
            </Typography>
          ) : null}
          {trailing}
        </Box>
        {lines.map((line) => (
          <Typography key={line} component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
            {line}
          </Typography>
        ))}
        {footer ? (
          <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
            {footer}
          </Typography>
        ) : null}
      </Box>
    </MuiLink>
  );
}

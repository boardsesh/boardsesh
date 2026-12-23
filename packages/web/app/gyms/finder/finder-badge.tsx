'use client';

import React, { useState } from 'react';
import Box from '@mui/material/Box';
import { mapPinPalette, type MapPinFamily } from '@boardsesh/velvet-tokens';
import { themeTokens } from '@/app/theme/theme-config';

type FinderBadgeProps = {
  /** The pin's letters: "K", "KT", "TS", "K+". */
  letters: string;
  family: MapPinFamily;
  /** The gym's square logo, already resolved against the backend origin. */
  logoUrl?: string | null;
  size?: number;
};

/**
 * The row and place-card badge (verdict §3, §10.2): the gym's logo when it has
 * one, else the pin's letters on the pin's fill. A logo that fails to load falls
 * back to the letters. Decorative for screen readers: the name follows, and the
 * board lines say what the letters say.
 */
export default function FinderBadge({ letters, family, logoUrl, size = 32 }: FinderBadgeProps) {
  const [logoFailed, setLogoFailed] = useState(false);
  if (logoUrl && !logoFailed) {
    return (
      <Box
        component="img"
        src={logoUrl}
        alt=""
        loading="lazy"
        onError={() => setLogoFailed(true)}
        sx={{
          flex: 'none',
          width: size,
          height: size,
          borderRadius: `${badgeRadius(size)}px`,
          objectFit: 'contain',
          backgroundColor: 'var(--semantic-surface-elevated)',
        }}
      />
    );
  }
  return (
    <Box
      aria-hidden="true"
      sx={{
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: `${badgeRadius(size)}px`,
        backgroundColor: mapPinPalette.fills[family],
        color: mapPinPalette.letters[family],
        fontSize: letters.length > 2 ? themeTokens.typography.fontSize.xs : themeTokens.typography.fontSize.sm,
        fontWeight: themeTokens.typography.fontWeight.bold,
        letterSpacing: '0.02em',
      }}
    >
      {letters}
    </Box>
  );
}

/** The app's pin corner: a rounded square, 8 at 32 px, so web and app draw the same shape. */
export function badgeRadius(size: number): number {
  return Math.round(size / 4);
}

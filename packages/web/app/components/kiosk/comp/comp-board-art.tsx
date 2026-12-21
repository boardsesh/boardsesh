'use client';

// The comp board's art: one climb, or the bare board when `frames` is empty.
// Same backend raster as the kiosk's board slots. Nothing is drawn over it;
// a mirrored rung flips the raster itself.

import React, { useMemo } from 'react';
import { boardFieldColorForScheme } from '@boardsesh/board-look';
import type { KioskTheme } from '@boardsesh/kiosk';
import type { BoardRouteIdentity } from '@/app/lib/types';
import { buildBoardRenderUrl, toFlatFrames } from '../../board-renderer/util';
import styles from './comp-board-art.module.css';

export default function CompBoardArt({
  board,
  frames,
  mirrored = false,
  theme,
}: {
  board: BoardRouteIdentity;
  /** Null or empty draws the bare board: the board is closed. */
  frames: string | null;
  mirrored?: boolean;
  theme: KioskTheme;
}) {
  const fieldColor = boardFieldColorForScheme(theme);
  const imageUrl = useMemo(
    () =>
      buildBoardRenderUrl(board, toFlatFrames(frames ?? '', board.board_name), { includeBackground: true, fieldColor }),
    [board, frames, fieldColor],
  );

  return (
    <div className={styles.picture}>
      <img className={mirrored ? `${styles.raster} ${styles.mirrored}` : styles.raster} src={imageUrl} alt="" />
    </div>
  );
}

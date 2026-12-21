'use client';

// The left column of every comp screen that shows the board: an optional
// heading (the live climb's grade and name), the art, and an optional caption
// under it (what is lit on the open board). Text sits beside the art, never on it.

import React, { type ReactNode } from 'react';
import type { CompClimbView, KioskTheme } from '@boardsesh/kiosk';
import type { BoardRouteIdentity } from '@/app/lib/types';
import { useTranslation } from 'react-i18next';
import CompBoardArt from './comp-board-art';
import CompGradeChip from './comp-grade-chip';
import { useCompFormat } from './use-comp-format';
import styles from './comp-climb.module.css';

/** A climb lit on the open board: phase B passes the wall's live climb from presence. */
export type CompWallClimb = {
  frames: string;
  name: string | null;
  gradeLabel: string | null;
  angle: number | null;
  mirrored: boolean;
};

export function CompClimbHeading({ climb, angle }: { climb: CompClimbView; angle: number }) {
  const { t } = useTranslation('kiosk');
  const format = useCompFormat();
  const grade = format.grade(climb.gradeLabel);
  const meta = [grade?.secondary ?? null, t('comp.climb.meta', { angle, number: climb.position })];
  if (climb.mirrored) {
    meta.push(t('comp.climb.mirrored'));
  }

  return (
    <div className={styles.heading}>
      {grade ? <CompGradeChip label={climb.gradeLabel} grade={grade} /> : null}
      <div className={styles.headingText}>
        <span className={styles.climbName}>{climb.climbName ?? t('comp.climb.unnamed')}</span>
        <span className={styles.climbMeta}>{meta.filter((part) => part !== null).join(' · ')}</span>
      </div>
    </div>
  );
}

export function CompArtColumn({
  board,
  theme,
  frames,
  mirrored = false,
  heading = null,
  caption = null,
}: {
  board: BoardRouteIdentity;
  theme: KioskTheme;
  frames: string | null;
  mirrored?: boolean;
  heading?: ReactNode;
  caption?: string | null;
}) {
  return (
    <div className={styles.artColumn}>
      {heading}
      <CompBoardArt board={board} frames={frames} mirrored={mirrored} theme={theme} />
      {caption ? <span className={styles.caption}>{caption}</span> : null}
    </div>
  );
}

/** "V3 Warm Up Jug · 35°" under the open board's art. */
export function useWallClimbCaption(wallClimb: CompWallClimb | null): string | null {
  const format = useCompFormat();
  if (wallClimb === null) {
    return null;
  }
  const grade = format.grade(wallClimb.gradeLabel);
  const title = [grade?.primary ?? null, wallClimb.name].filter((part) => part !== null).join(' ');
  const parts = [title === '' ? null : title, wallClimb.angle === null ? null : `${wallClimb.angle}°`];
  const caption = parts.filter((part) => part !== null).join(' · ');
  return caption === '' ? null : caption;
}

'use client';

// Dev preview only: the lead-up card in the rail column beside a stand-in for
// the kiosk's normal board slot, laid out like the single-board preset. The
// real kiosk page puts the card on top of its rail (kiosk-comp-layout.tsx).

import React from 'react';
import { splitCompGrade, type CompScreenModel, type KioskTheme } from '@boardsesh/kiosk';
import type { BoardRouteIdentity } from '@/app/lib/types';
import CompBoardArt from '@/app/components/kiosk/comp/comp-board-art';
import CompLeadUpCard from '@/app/components/kiosk/comp/comp-lead-up-card';
import styles from './comp-lead-up-preview.module.css';

type NormalClimb = { boardName: string; name: string; grade: string; angle: number; frames: string };

export default function CompLeadUpPreview({
  model,
  board,
  theme,
  followUrl,
  normalClimb,
}: {
  model: Extract<CompScreenModel, { kind: 'lead_up' }>;
  board: BoardRouteIdentity;
  theme: KioskTheme;
  followUrl: string | null;
  normalClimb: NormalClimb;
}) {
  return (
    <div className={styles.page}>
      <section className={styles.slot}>
        <CompBoardArt board={board} frames={normalClimb.frames} theme={theme} />
        <div className={styles.identity}>
          <span className={styles.overline}>{`${normalClimb.boardName} · ${normalClimb.angle}°`}</span>
          <span
            className={styles.name}
          >{`${splitCompGrade(normalClimb.grade)?.primary ?? ''} ${normalClimb.name}`}</span>
        </div>
      </section>
      <CompLeadUpCard model={model} followUrl={followUrl} />
    </div>
  );
}

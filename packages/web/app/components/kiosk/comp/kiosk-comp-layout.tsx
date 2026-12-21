'use client';

// The kiosk's preset grid with the comp lead-up card: a comp that has not
// started yet takes the top of the rail column beside the board slots, and
// opens a rail column when the leaderboard is off.

import React, { useMemo, type ReactNode } from 'react';
import { buildCompLeadUpCard, type KioskPreset } from '@boardsesh/kiosk';
import KioskLayout from '../kiosk-layout';
import CompLeadUpCard from './comp-lead-up-card';
import { useKioskComp } from './kiosk-comp-feeds';
import styles from './kiosk-comp-layout.module.css';

export default function KioskCompLayout({
  preset,
  rail,
  children,
}: {
  preset: KioskPreset;
  rail?: ReactNode;
  children: ReactNode;
}) {
  const { display } = useKioskComp();
  const leadUpSnapshot = display.mode === 'lead_up' ? display.snapshot : null;
  const leadUpModel = useMemo(
    () => (leadUpSnapshot === null ? null : buildCompLeadUpCard(leadUpSnapshot)),
    [leadUpSnapshot],
  );

  if (leadUpModel === null) {
    return (
      <KioskLayout preset={preset} rail={rail}>
        {children}
      </KioskLayout>
    );
  }
  // No QR on the card yet: there is no public comp page to send people to.
  const card = <CompLeadUpCard model={leadUpModel} followUrl={null} />;
  return (
    <KioskLayout
      preset={preset}
      rail={
        rail ? (
          <div className={styles.railStack}>
            {card}
            <div className={styles.railRest}>{rail}</div>
          </div>
        ) : (
          card
        )
      }
    >
      {children}
    </KioskLayout>
  );
}

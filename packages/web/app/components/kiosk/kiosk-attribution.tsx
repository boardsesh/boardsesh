'use client';

// Non-removable "Powered by Boardsesh" mark. The brand name stays untranslated
// (trademark convention); only the "Powered by" prefix localizes.
//
// The pill sits at the bottom right, clear of the optional leaderboard rail.

import React from 'react';
import { useTranslation } from 'react-i18next';
import styles from './kiosk-attribution.module.css';

const BRAND_NAME = 'Boardsesh';

export default function KioskAttribution({ hasRail = false }: { hasRail?: boolean }) {
  const { t } = useTranslation('kiosk');
  const overlayClassName = hasRail ? `${styles.attribution} ${styles.withRail}` : styles.attribution;
  return (
    <a className={overlayClassName} href="https://boardsesh.com" target="_blank" rel="noopener noreferrer">
      {t('attribution.poweredBy')} <span className={styles.brand}>{BRAND_NAME}</span>
    </a>
  );
}

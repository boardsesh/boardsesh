'use client';

// Lives as shapes: a filled disc per life left, a hollow grey ring per life
// lost. Sized in em, so a pip follows the text it sits beside. `drainingIndex`
// marks the life a LIFE LOST call just took: that one disc drains once.

import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CompLives as CompLivesValue } from '@boardsesh/kiosk';
import styles from './comp-lives.module.css';

export default function CompLives({
  lives,
  drainingIndex = null,
  className,
}: {
  lives: CompLivesValue;
  drainingIndex?: number | null;
  className?: string;
}) {
  const { t } = useTranslation('kiosk');
  const pips = Array.from({ length: Math.max(0, lives.total) }, (_, index) => index);
  const label = t('comp.livesLeft', { left: lives.left, total: lives.total });

  return (
    <span className={className ? `${styles.lives} ${className}` : styles.lives} role="img" aria-label={label}>
      {pips.map((index) => {
        let pipClass = index < lives.left ? styles.left : styles.lost;
        if (index === drainingIndex) {
          pipClass = `${styles.lost} ${styles.draining}`;
        }
        return <span key={index} className={`${styles.pip} ${pipClass}`} />;
      })}
    </span>
  );
}

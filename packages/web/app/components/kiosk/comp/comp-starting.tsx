'use client';

// A category about to start: its rules, where each division comes in, and the
// running order. The art beside it is the bare board: the board is closed.

import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CompCategoryHeading, CompDivisionStart, CompEntrantLabel } from '@boardsesh/kiosk';
import { useCompFormat } from './use-comp-format';
import styles from './comp-panels.module.css';

export default function CompStarting({
  category,
  divisions,
  runningOrder,
  hiddenRunningOrderCount,
}: {
  category: CompCategoryHeading;
  divisions: CompDivisionStart[];
  runningOrder: CompEntrantLabel[];
  hiddenRunningOrderCount: number;
}) {
  const { t } = useTranslation('kiosk');
  const format = useCompFormat();
  const firstClimb = Math.min(...divisions.map((division) => division.startClimb));

  return (
    <section className={styles.panel}>
      <h2 className={styles.categoryTitle}>{category.name}</h2>
      <p className={styles.rules}>{t('comp.starting.rules', { angle: category.angle, count: category.lives })}</p>
      {/* One line for every division, so the running order keeps six rows. */}
      <p className={styles.divisionStarts}>
        {divisions
          .map((division) =>
            division.startClimb === firstClimb
              ? t('comp.starting.startsAt', { division: division.name, number: division.startClimb })
              : t('comp.starting.joinsAt', { division: division.name, number: division.startClimb }),
          )
          .join(' · ')}
      </p>
      <h3 className={styles.panelLabel}>{t('comp.starting.runningOrder')}</h3>
      <ol className={styles.runningOrder}>
        {runningOrder.map((entrant) => (
          <li key={entrant.entrantUuid} className={styles.runningOrderEntry}>
            <span className={styles.runningOrderNumber}>{entrant.runningOrder}</span>
            <span className={styles.runningOrderName}>{format.name(entrant)}</span>
          </li>
        ))}
        {hiddenRunningOrderCount > 0 ? (
          <li className={`${styles.runningOrderEntry} ${styles.muted}`}>
            {t('comp.field.more', { number: hiddenRunningOrderCount })}
          </li>
        ) : null}
      </ol>
    </section>
  );
}

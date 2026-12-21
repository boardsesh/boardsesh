'use client';

// TODAY: every category with its angle, rough start and who is here. Used on
// the doors screen at 5vh and, in kiosk type, on the lead-up card.

import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CompScheduleRow } from '@boardsesh/kiosk';
import { useCompFormat } from './use-comp-format';
import styles from './comp-panels.module.css';

function useWhen(row: CompScheduleRow): string | null {
  const { t } = useTranslation('kiosk');
  const format = useCompFormat();
  if (row.status === 'finished' || row.status === 'published') {
    return t('comp.schedule.done');
  }
  if (row.status === 'live' || row.status === 'paused') {
    return t('comp.schedule.onNow');
  }
  const time = format.time(row.startAt);
  return time === null ? null : `~${time}`;
}

function ScheduleLine({ row, showHere }: { row: CompScheduleRow; showHere: boolean }) {
  const { t } = useTranslation('kiosk');
  const when = useWhen(row);
  return (
    <li className={styles.scheduleRow}>
      <span className={styles.scheduleName}>{row.name}</span>
      <span className={styles.scheduleAngle}>{`${row.angle}°`}</span>
      <span className={styles.scheduleWhen}>{when ?? ''}</span>
      {showHere ? (
        <span className={styles.scheduleHere}>
          {t('comp.schedule.here', { checkedIn: row.checkedInCount, total: row.entrantCount })}
        </span>
      ) : null}
    </li>
  );
}

export default function CompSchedule({
  schedule,
  showHere,
  className,
}: {
  schedule: CompScheduleRow[];
  /** "18 of 22 here" once check-in is open. */
  showHere: boolean;
  className?: string;
}) {
  const classNames = [styles.schedule, showHere ? null : styles.scheduleNoHere, className ?? null];
  return (
    <ol className={classNames.filter(Boolean).join(' ')}>
      {schedule.map((row) => (
        <ScheduleLine key={row.categoryUuid} row={row} showHere={showHere} />
      ))}
    </ol>
  );
}

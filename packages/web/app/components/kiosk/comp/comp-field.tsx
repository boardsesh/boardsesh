'use client';

// Who is still in, by division, and the OUT stack under each. The model picks
// the name size (10vh with four left, 4vh with a full field) and which rows
// fit; this only lays them out. `final` puts every name in one wide column.

import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CompField as CompFieldValue, CompFieldColumn, CompFieldRow, CompOutRow } from '@boardsesh/kiosk';
import CompLives from './comp-lives';
import { useCompFormat } from './use-comp-format';
import styles from './comp-field.module.css';

const NAME_SIZE_CLASS: Record<CompFieldValue['nameSizeVh'], string> = {
  10: styles.size10,
  8: styles.size8,
  6: styles.size6,
  5: styles.size5,
  4: styles.size4,
};

function RowMarker({ row }: { row: CompFieldRow }) {
  const { t } = useTranslation('kiosk');
  if (row.onMat) {
    return (
      <span className={`${styles.marker} ${styles.markerOnMat}`} role="img" aria-label={t('comp.field.onMat')}>
        <svg viewBox="0 0 10 10" aria-hidden>
          <path d="M2 1 L9 5 L2 9 Z" fill="currentColor" />
        </svg>
      </span>
    );
  }
  if (row.through) {
    return (
      <span className={`${styles.marker} ${styles.markerThrough}`} role="img" aria-label={t('comp.field.through')}>
        <svg viewBox="0 0 10 10" aria-hidden>
          <path d="M1.5 5.2 L4 7.8 L8.8 2.4" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </span>
    );
  }
  return <span className={styles.marker} aria-hidden />;
}

function FieldRows({ column, rowsClassName }: { column: CompFieldColumn; rowsClassName: string }) {
  const { t } = useTranslation('kiosk');
  const format = useCompFormat();
  return (
    <ol className={rowsClassName}>
      {column.rows.map((row) => (
        <li key={row.entrant.entrantUuid} className={row.onMat ? `${styles.row} ${styles.rowOnMat}` : styles.row}>
          <RowMarker row={row} />
          <span className={styles.name}>{format.name(row.entrant)}</span>
          <CompLives lives={row.lives} />
        </li>
      ))}
      {column.hiddenRowCount > 0 ? (
        <li className={styles.more}>{t('comp.field.more', { number: column.hiddenRowCount })}</li>
      ) : null}
    </ol>
  );
}

function OutEntry({ row }: { row: CompOutRow }) {
  const format = useCompFormat();
  return (
    <>
      <span className={styles.outPlace}>{format.ordinalPlace(row.place, row.sharedPlace)}</span>
      <span className={styles.outName}>{format.name(row.entrant)}</span>
      <span className={styles.outGrade}>{format.grade(row.gradeReached)?.primary ?? ''}</span>
    </>
  );
}

function OutStack({ column }: { column: CompFieldColumn }) {
  const { t } = useTranslation('kiosk');
  if (column.out.length === 0) {
    return null;
  }
  return (
    <div className={styles.outBlock}>
      {/* "+ N more" shares the OUT line so the stack never pushes the field up. */}
      <span className={styles.outHeadingLine}>
        <span className={styles.outHeading}>{t('comp.field.out')}</span>
        {column.hiddenOutCount > 0 ? (
          <span className={styles.outMore}>{t('comp.field.more', { number: column.hiddenOutCount })}</span>
        ) : null}
      </span>
      <ol className={styles.outRows}>
        {column.out.map((row) => (
          <li
            key={row.entrant.entrantUuid}
            className={row.justOut ? `${styles.outRow} ${styles.justOut}` : styles.outRow}
          >
            <OutEntry row={row} />
          </li>
        ))}
      </ol>
    </div>
  );
}

function ColumnHeading({ column }: { column: CompFieldColumn }) {
  const { t } = useTranslation('kiosk');
  return (
    <h3 className={styles.columnHeading}>
      {column.joinsAtClimb === null
        ? t('comp.field.stillIn', { division: column.divisionName, number: column.stillInCount })
        : `${column.divisionName} · ${t('comp.field.joinsAt', { number: column.joinsAtClimb })}`}
    </h3>
  );
}

export default function CompField({ field }: { field: CompFieldValue }) {
  const { t } = useTranslation('kiosk');
  const sizeClass = NAME_SIZE_CLASS[field.nameSizeVh];

  if (field.layout === 'final') {
    const climbing = field.columns.filter((column) => column.rows.length > 0 || column.joinsAtClimb !== null);
    const withOuts = field.columns.filter((column) => column.out.length > 0);
    return (
      <div className={styles.final}>
        <div className={styles.finalGroups}>
          {climbing.map((column) => (
            <section key={column.divisionUuid} className={styles.finalGroup}>
              <ColumnHeading column={column} />
              <FieldRows column={column} rowsClassName={`${styles.finalRows} ${sizeClass}`} />
            </section>
          ))}
        </div>
        {withOuts.length > 0 ? (
          <div className={styles.finalOut}>
            {withOuts.map((column) => (
              <p key={column.divisionUuid} className={styles.finalOutLine}>
                <span className={styles.outHeading}>
                  {column.divisionName} · {t('comp.field.out')}
                </span>
                {column.out.map((row) => (
                  <span
                    key={row.entrant.entrantUuid}
                    className={row.justOut ? `${styles.finalOutEntry} ${styles.justOut}` : styles.finalOutEntry}
                  >
                    <OutEntry row={row} />
                  </span>
                ))}
                {column.hiddenOutCount > 0 ? (
                  <span className={styles.outMore}>{t('comp.field.more', { number: column.hiddenOutCount })}</span>
                ) : null}
              </p>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className={styles.columns}>
      {field.columns.map((column) => (
        <section key={column.divisionUuid} className={styles.column}>
          <ColumnHeading column={column} />
          <FieldRows column={column} rowsClassName={`${styles.rows} ${sizeClass}`} />
          <OutStack column={column} />
        </section>
      ))}
    </div>
  );
}

'use client';

// A result call in the band along the bottom: SENT, LIFE LOST, OUT, WINNER.
// It takes the whole band (the QR steps aside) for as long as the model keeps
// the call, and plays its entrance once per call: the parent keys it on
// `call.key`. A fall is not a call; the UP NOW attempt count just ticks.

import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CompCall } from '@boardsesh/kiosk';
import CompLives from './comp-lives';
import { useCompFormat } from './use-comp-format';
import styles from './comp-band.module.css';

const KIND_CLASS: Record<CompCall['kind'], string> = {
  sent: styles.callSent,
  through_all: styles.callSent,
  life_lost: styles.callLifeLost,
  out: styles.callOut,
  winner: styles.callWinner,
};

/** Long call words drop a size so the name beside them still fits. */
function callWordClass(word: string): string {
  if (word.length <= 6) {
    return styles.callWordHero;
  }
  return word.length <= 10 ? styles.callWordLarge : styles.callWordMedium;
}

function CallIcon({ kind }: { kind: CompCall['kind'] }) {
  if (kind === 'sent' || kind === 'through_all') {
    return (
      <svg className={styles.callIcon} viewBox="0 0 10 10" aria-hidden>
        <path d="M1.5 5.2 L4 7.8 L8.8 2.4" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    );
  }
  if (kind === 'out') {
    return (
      <svg className={styles.callIcon} viewBox="0 0 10 10" aria-hidden>
        <path d="M2 2 L8 8 M8 2 L2 8" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    );
  }
  if (kind === 'winner') {
    return (
      <svg className={styles.callIcon} viewBox="0 0 10 10" aria-hidden>
        <path
          d="M5 0.6 L6.3 3.6 L9.5 3.9 L7.1 6 L7.8 9.2 L5 7.5 L2.2 9.2 L2.9 6 L0.5 3.9 L3.7 3.6 Z"
          fill="currentColor"
        />
      </svg>
    );
  }
  return null;
}

function useCallText(call: CompCall): { word: string; detail: string | null } {
  const { t } = useTranslation('kiosk');
  const format = useCompFormat();
  switch (call.kind) {
    case 'sent':
      return {
        word: t('comp.call.sent'),
        detail: call.nextClimbNumber === null ? null : t('comp.call.throughTo', { number: call.nextClimbNumber }),
      };
    case 'through_all':
      return { word: t('comp.call.sent'), detail: t('comp.call.toppedAll') };
    case 'life_lost':
      return { word: t('comp.call.lifeLost'), detail: t('comp.call.livesLeft', { count: call.lives.left }) };
    case 'out': {
      const place = format.ordinalPlace(call.place, call.sharedPlace);
      const grade = format.grade(call.gradeReached)?.primary ?? null;
      if (place !== null && grade !== null) {
        return { word: t('comp.call.out'), detail: t('comp.call.reached', { place, grade }) };
      }
      return { word: t('comp.call.out'), detail: place };
    }
    case 'winner': {
      const grade = format.grade(call.gradeReached)?.primary ?? null;
      const lastOneIn = grade === null ? t('comp.call.lastOneIn') : t('comp.call.lastOneInTopped', { grade });
      return {
        word: t('comp.call.winner'),
        detail: call.divisionName === null ? lastOneIn : `${call.divisionName} · ${lastOneIn}`,
      };
    }
  }
}

export default function CompCallBand({ call }: { call: CompCall }) {
  const format = useCompFormat();
  const { word, detail } = useCallText(call);
  let lives = null;
  if (call.kind === 'sent') {
    lives = <CompLives lives={call.lives} className={styles.callLives} />;
  } else if (call.kind === 'life_lost') {
    lives = <CompLives lives={call.lives} drainingIndex={call.lives.left} className={styles.callLives} />;
  }

  return (
    <div className={`${styles.call} ${KIND_CLASS[call.kind]}`} role="status" aria-live="polite">
      <CallIcon kind={call.kind} />
      <span className={`${styles.callWord} ${callWordClass(word)}`}>{word}</span>
      <span className={styles.callWho}>
        <span className={styles.callName}>{format.name(call.entrant)}</span>
        {detail ? <span className={styles.callDetail}>{detail}</span> : null}
      </span>
      {lives}
    </div>
  );
}

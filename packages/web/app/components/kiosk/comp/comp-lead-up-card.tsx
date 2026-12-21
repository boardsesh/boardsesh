'use client';

// The week before a comp: a card in the kiosk's rail column beside the normal
// board slots (it takes the rail column even when the leaderboard is off).
// Kiosk type, not comp type: this is read up close, like the rail.

import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CompScreenModel } from '@boardsesh/kiosk';
import { CompFollowQr } from './comp-band';
import CompSchedule from './comp-schedule';
import { CompTimeZoneContext, useCompFormat } from './use-comp-format';
import styles from './comp-lead-up-card.module.css';

type CompLeadUpModel = Extract<CompScreenModel, { kind: 'lead_up' }>;

function LeadUpBody({ model, followUrl }: { model: CompLeadUpModel; followUrl: string | null }) {
  const { t } = useTranslation('kiosk');
  const format = useCompFormat();
  const date = format.date(model.doorsAt);
  const time = format.time(model.doorsAt);

  return (
    <section className={styles.card}>
      <span className={styles.overline}>{t('comp.leadUp.title', { board: model.heading.boardName })}</span>
      <h2 className={styles.name}>{model.heading.compName}</h2>
      {date && time ? <p className={styles.when}>{t('comp.leadUp.doors', { date, time })}</p> : null}
      <CompSchedule schedule={model.schedule} showHere={false} className={styles.schedule} />
      {followUrl ? <CompFollowQr url={followUrl} caption={t('comp.leadUp.scan')} /> : null}
    </section>
  );
}

export default function CompLeadUpCard({
  model,
  followUrl,
  timeZone,
}: {
  model: CompLeadUpModel;
  followUrl: string | null;
  timeZone?: string;
}) {
  return (
    <CompTimeZoneContext.Provider value={timeZone}>
      <LeadUpBody model={model} followUrl={followUrl} />
    </CompTimeZoneContext.Provider>
  );
}

'use client';

// The comp takeover: a 16:9 scoreboard from doors to the last podium. Renders
// a CompScreenModel from @boardsesh/kiosk and nothing else: what to show, when
// a call expires and how big names are all come from the model. Header on top,
// the board (or podiums) in the middle, the band along the bottom.

import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CompScreenModel, KioskTheme } from '@boardsesh/kiosk';
import type { BoardRouteIdentity } from '@/app/lib/types';
import { CompArtColumn, CompClimbHeading, useWallClimbCaption, type CompWallClimb } from './comp-art-column';
import { CompBand, CompBandMessage, CompUpNowBand } from './comp-band';
import CompField from './comp-field';
import { CompPodiums, CompResults } from './comp-podiums';
import CompSchedule from './comp-schedule';
import CompStarting from './comp-starting';
import { CompTimeZoneContext, useCompFormat } from './use-comp-format';
import panelStyles from './comp-panels.module.css';
import styles from './comp-screen.module.css';

/** Every full-screen state; the lead-up shows as a card beside normal content instead. */
export type CompTakeoverModel = Exclude<CompScreenModel, { kind: 'lead_up' }>;

export type CompScreenProps = {
  model: CompTakeoverModel;
  gym: { name: string; logoUrl: string | null };
  /** The comp board, for the art. */
  board: BoardRouteIdentity;
  theme: KioskTheme;
  /** The public comp page; the QR is left out without one. */
  followUrl: string | null;
  /** What is lit on the open board during doors and breaks; null draws the bare board. */
  wallClimb?: CompWallClimb | null;
  /** The gym's time zone, once the comp carries one. */
  timeZone?: string;
};

function useHeader(model: CompTakeoverModel): { heading: string; status: string; live: boolean } {
  const { t } = useTranslation('kiosk');
  const format = useCompFormat();
  const compName = model.heading.compName;
  switch (model.kind) {
    case 'doors_open': {
      const day = format.date(model.doorsAt);
      return {
        heading: day === null ? compName : `${compName} · ${day}`,
        status: t('comp.status.boardOpen'),
        live: false,
      };
    }
    case 'comp_finished':
      return {
        heading: `${compName} · ${t('comp.heading.results')}`,
        status: t('comp.status.finished'),
        live: false,
      };
    default: {
      const heading = `${compName} · ${model.category.name} · ${model.category.angle}°`;
      if (model.kind === 'climb_live') {
        const number = model.climb.position;
        return model.climbIsLive
          ? { heading, status: t('comp.status.climbLive', { number }), live: true }
          : { heading, status: t('comp.status.climbDone', { number }), live: false };
      }
      const status: Record<typeof model.kind, string> = {
        category_starting: t('comp.status.startingSoon'),
        break: t('comp.status.break'),
        category_finished: t('comp.status.finished'),
      };
      return { heading, status: status[model.kind], live: false };
    }
  }
}

function CompHeader({ model, gym }: { model: CompTakeoverModel; gym: CompScreenProps['gym'] }) {
  const { heading, status, live } = useHeader(model);
  return (
    <header className={styles.header}>
      {gym.logoUrl ? (
        <img className={styles.logo} src={gym.logoUrl} alt={gym.name} />
      ) : (
        <span className={styles.gymName}>{gym.name}</span>
      )}
      <span className={styles.heading}>{heading}</span>
      <span className={live ? `${styles.status} ${styles.statusLive}` : styles.status}>{status}</span>
    </header>
  );
}

function CompMain({ model, board, theme, wallClimb }: CompScreenProps) {
  const { t } = useTranslation('kiosk');
  const wallCaption = useWallClimbCaption(wallClimb ?? null);
  const wallArt = (
    <CompArtColumn
      board={board}
      theme={theme}
      frames={wallClimb?.frames ?? null}
      mirrored={wallClimb?.mirrored ?? false}
      caption={wallCaption}
    />
  );

  switch (model.kind) {
    case 'doors_open':
      return (
        <div className={styles.main}>
          {wallArt}
          <section className={panelStyles.panel}>
            <h2 className={panelStyles.panelLabel}>{t('comp.schedule.title')}</h2>
            <CompSchedule schedule={model.schedule} showHere />
            <p className={panelStyles.muted}>{t('comp.schedule.timesMove')}</p>
          </section>
        </div>
      );
    case 'category_starting':
      return (
        <div className={styles.main}>
          <CompArtColumn board={board} theme={theme} frames={null} />
          <CompStarting
            category={model.category}
            divisions={model.divisions}
            runningOrder={model.runningOrder}
            hiddenRunningOrderCount={model.hiddenRunningOrderCount}
          />
        </div>
      );
    case 'climb_live':
      return (
        <div className={styles.main}>
          <CompArtColumn
            board={board}
            theme={theme}
            frames={model.climb.frames}
            mirrored={model.climb.mirrored}
            heading={<CompClimbHeading climb={model.climb} angle={model.category.angle} />}
          />
          <CompField field={model.field} />
        </div>
      );
    case 'break':
      return (
        <div className={styles.main}>
          {wallArt}
          <CompField field={model.field} />
        </div>
      );
    case 'category_finished':
      return (
        <div className={styles.mainWide}>
          <CompPodiums podiums={model.podiums} />
        </div>
      );
    case 'comp_finished':
      return (
        <div className={styles.mainWide}>
          <CompResults results={model.results} />
        </div>
      );
  }
}

function CompBandContent({ model, hasFollowLink }: { model: CompTakeoverModel; hasFollowLink: boolean }) {
  const { t } = useTranslation('kiosk');
  const format = useCompFormat();
  switch (model.kind) {
    case 'doors_open': {
      const next = model.nextCategory;
      const time = next ? format.time(next.startAt) : null;
      let detail = t('comp.doors.untilNext');
      if (next && time) {
        detail = t('comp.doors.untilCalled', { category: next.name, time });
      } else if (next) {
        detail = t('comp.doors.untilCalledNoTime', { category: next.name });
      }
      return <CompBandMessage title={t('comp.status.boardOpen')} detail={detail} />;
    }
    case 'category_starting':
      return (
        <CompBandMessage
          title={t('comp.starting.label')}
          detail={model.firstUp ? t('comp.starting.firstUp', { name: format.name(model.firstUp) }) : null}
        />
      );
    case 'climb_live':
      return <CompUpNowBand upNow={model.climbIsLive ? model.upNow : null} />;
    case 'break':
      return (
        <CompBandMessage
          title={t('comp.status.break')}
          detail={model.resumeClimbNumber === null ? null : t('comp.break.backAt', { number: model.resumeClimbNumber })}
        />
      );
    case 'category_finished': {
      const next = model.nextCategory;
      const time = next ? format.time(next.startAt) : null;
      let detail = t('comp.finished.lastCategory');
      if (next && time) {
        detail = t('comp.finished.next', { category: next.name, angle: next.angle, time });
      } else if (next) {
        detail = t('comp.finished.nextNoTime', { category: next.name, angle: next.angle });
      }
      return <CompBandMessage title={t('comp.status.boardOpen')} detail={detail} />;
    }
    case 'comp_finished':
      // "Scan to see the whole comp" only beside a QR that leads there.
      return hasFollowLink ? (
        <CompBandMessage title={t('comp.results.title')} detail={t('comp.results.scan')} />
      ) : (
        <CompBandMessage title={t('comp.status.thanksForComing')} detail={null} />
      );
  }
}

export default function CompScreen(props: CompScreenProps) {
  const { t } = useTranslation('kiosk');
  const { model, gym, followUrl, timeZone } = props;
  const showsResults = model.kind === 'category_finished' || model.kind === 'comp_finished';

  return (
    <CompTimeZoneContext.Provider value={timeZone}>
      <div className={styles.stage}>
        <div className={styles.frame}>
          <CompHeader model={model} gym={gym} />
          <CompMain {...props} />
          <CompBand
            call={model.call}
            followUrl={followUrl}
            qrCaption={showsResults ? t('comp.qr.fullResults') : t('comp.qr.followLive')}
          >
            <CompBandContent model={model} hasFollowLink={followUrl !== null} />
          </CompBand>
        </div>
      </div>
    </CompTimeZoneContext.Provider>
  );
}

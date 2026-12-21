'use client';

// The band along the bottom of every comp screen: its own strip, never over
// the art. It holds a call while one shows; otherwise the screen's message
// (UP NOW, BOARD OPEN, …) with the follow-live QR on the right.

import React, { type ReactNode } from 'react';
import Box from '@mui/material/Box';
import { QRCodeSVG } from 'qrcode.react';
import { useTranslation } from 'react-i18next';
import type { CompCall, CompUpNow } from '@boardsesh/kiosk';
import CompCallBand from './comp-call-band';
import CompLives from './comp-lives';
import { useCompFormat } from './use-comp-format';
import styles from './comp-band.module.css';

/** A QR needs a light quiet zone to scan, so it sits on a white tile in either kiosk theme. */
export function CompFollowQr({ url, caption }: { url: string; caption: string }) {
  return (
    <div className={styles.qr}>
      <Box className={styles.qrTile} sx={{ bgcolor: 'common.white' }}>
        <QRCodeSVG className={styles.qrCode} value={url} size={160} level="M" marginSize={1} aria-hidden />
      </Box>
      <span className={styles.qrCaption}>{caption}</span>
    </div>
  );
}

export function CompBand({
  call,
  followUrl,
  qrCaption,
  children,
}: {
  call: CompCall | null;
  followUrl: string | null;
  qrCaption: string;
  children: ReactNode;
}) {
  if (call !== null) {
    return (
      <div className={styles.band}>
        <CompCallBand key={call.key} call={call} />
      </div>
    );
  }
  return (
    <div className={styles.band}>
      <div className={styles.message}>{children}</div>
      {followUrl ? <CompFollowQr url={followUrl} caption={qrCaption} /> : null}
    </div>
  );
}

/** "BOARD OPEN" over one line of detail. */
export function CompBandMessage({ title, detail }: { title: string; detail: ReactNode }) {
  return (
    <>
      <span className={styles.title}>{title}</span>
      {detail ? <span className={styles.detail}>{detail}</span> : null}
    </>
  );
}

/** UP NOW at crowd size, with lives and attempt, then NEXT and THEN. */
export function CompUpNowBand({ upNow }: { upNow: CompUpNow | null }) {
  const { t } = useTranslation('kiosk');
  const format = useCompFormat();
  if (upNow === null) {
    return <CompBandMessage title={t('comp.climb.nextSoon')} detail={null} />;
  }
  const [next, then] = upNow.next;
  return (
    <div className={styles.upNow}>
      <div className={styles.upNowMain}>
        <span className={styles.label}>{t('comp.upNow.label')}</span>
        <span className={styles.upNowLine}>
          <span className={styles.upNowName}>{format.name(upNow.entrant)}</span>
          <CompLives lives={upNow.lives} className={styles.upNowLives} />
          <span className={styles.attempt}>{t('comp.upNow.attempt', { number: upNow.attempt })}</span>
        </span>
      </div>
      {next ? (
        <div className={styles.nextList}>
          <span className={styles.label}>{t('comp.upNow.next')}</span>
          <span className={styles.nextName}>{format.name(next)}</span>
          {then ? (
            <>
              <span className={styles.label}>{t('comp.upNow.then')}</span>
              <span className={styles.nextName}>{format.name(then)}</span>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import { nowMs } from '../../lib/clock';
import { isBeingSaved } from '../../lib/video-post/log-to-post';
import { logDay } from '../climb-videos/log-words';
import { formatLogResult } from '../play-drawer/logbook/log-lines';

/** What the video goes on. `waiting` while the logbook has not answered, and then the server picks. */
export type LogOnPost =
  | { kind: 'log'; log: LogbookEntry }
  /** One they came from, before the logbook has it. */
  | { kind: 'unseen' }
  /** `climbedAt` is null while its day is not known, and `isDayOnly` when nobody knows the time. */
  | { kind: 'new'; angle: number; climbedAt: string | null; isDayOnly?: boolean }
  /** Theirs to say. Until then nobody knows who can watch. */
  | { kind: 'which' }
  | { kind: 'waiting' }
  /** The same where the server can't pick, so they wait for the logbook, or make a new log. */
  | { kind: 'getting'; hasFailed: boolean };

/** The log of a send under its climb: "Flash · 9 Nov 2025". */
export function useLogLine(on: LogOnPost | null): string {
  const { t } = useTranslation('video');
  const { t: sessionT } = useTranslation('session');
  switch (on?.kind) {
    case 'log':
      return [
        formatLogResult(on.log, sessionT),
        isBeingSaved(on.log.uuid) ? t('log.beingSaved') : logDay(on.log.climbed_at, nowMs(), sessionT),
      ].join(' · ');
    case 'new':
      return [t('log.new'), on.climbedAt && logDay(on.climbedAt, nowMs(), sessionT)].filter(Boolean).join(' · ');
    case 'which':
      return t('sendBatch.look.log');
    case 'unseen':
      return t('log.cameFrom');
    case 'waiting':
      return t('log.fits');
    case 'getting':
      return on.hasFailed ? t('log.failed') : t('log.loading');
    case undefined:
      return '';
  }
}

/** Whether what it goes on is a send. Anything nobody knows yet counts as one. */
export const isOnASend = (on: LogOnPost, status: 'flash' | 'send' | 'attempt' | undefined) =>
  on.kind === 'log' ? on.log.is_ascent : status !== 'attempt';

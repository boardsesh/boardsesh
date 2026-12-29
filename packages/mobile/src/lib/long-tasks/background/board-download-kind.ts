import { hasEnded, movesByItself, progressFraction, type TaskRecord } from '@boardsesh/long-tasks';
import { getPendingUserStartedDownloads, onDownloadAsked } from '../../../offline/download-keep-awake-store';
import { getDownloadActivity, subscribeDownloadActivity } from '../../../sync/download-activity-store';
import type { Transfer } from '../../background-work/share-work';
import { downloadWork } from '../../background-work/shared-work';
import { DOWNLOAD_KIND } from '../adapters/board-download-record';
import { boardDownloadWords } from '../adapters/board-download-words';
import { longTasks } from '../registry';
import type { BackgroundKind } from './types';

/** How much of what is left the bar goes on by, at each sign that rows came in. */
const CREEP = 0.02;
const CREEP_CEILING = 0.95;

/**
 * How far a download is for the card. The engine can't say it for the climbs that come page by page, and the row says so.
 * But iOS may end a card that stands still, so there the bar goes on a little with every page and never gets to the end.
 */
export function creepingFraction(tickedAt: (id: string) => number | undefined) {
  const shown = new Map<string, { fraction: number; tick: number | undefined }>();
  return ({ id, progress, updatedAt }: TaskRecord): number => {
    const before = shown.get(id);
    const tick = tickedAt(id) ?? updatedAt;
    const known = progressFraction(progress);
    const from = before?.fraction ?? 0;
    const crept = before && before.tick !== tick ? from + Math.max(0, CREEP_CEILING - from) * CREEP : from;
    const fraction = known ?? crept;
    shown.set(id, { fraction, tick });
    return fraction;
  };
}

/** The bytes of the file, for Android. Undefined while the climbs are unpacked: that is work on the phone itself. */
export function downloadTransfer(): Transfer | undefined {
  const progress = getDownloadActivity()?.progress;
  if (!progress) {
    return { total: null, sent: 0 };
  }
  const { scopeKey, phase, wireBytes, wireBytesDone } = progress;
  const isLocal = phase === 'unpacking' || phase === 'finishing';
  // An automatic download isn't on the card, so its bytes aren't either.
  return isLocal || !getPendingUserStartedDownloads().includes(scopeKey)
    ? undefined
    : { total: wireBytes, sent: wireBytesDone ?? 0 };
}

/** Boards the climber made available offline, downloaded and unpacked in the background. */
export function boardDownloadKind(): BackgroundKind {
  return {
    kind: DOWNLOAD_KIND,
    work: downloadWork,
    words: boardDownloadWords,
    // It can't pause, and a stop loses nothing.
    button: (tCommon, action) => (action === 'stop' ? tCommon('backgroundWork.stopDownload') : null),
    // One that goes on after a relaunch asks for nothing until they tap or come back to the app.
    asked: onDownloadAsked,
    // No signal keeps the card that is there, and is no reason to ask for one.
    isMoving: ({ state }) =>
      !hasEnded(state) &&
      movesByItself(state) &&
      (state.is !== 'waiting' || state.reason !== 'signal' || downloadWork.isOnCard()),
    fraction: creepingFraction(longTasks.tickedAt),
    changes: [subscribeDownloadActivity],
    transfer: downloadTransfer,
  };
}

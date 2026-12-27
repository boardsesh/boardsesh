import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import { cloudDownloads, worthSaying } from '../../lib/attempts/cloud-downloads';
import type { CloudHold } from '../../lib/attempts/cloud-queue';
import type { Archive } from '../../lib/attempts/use-archive';
import { useCloudItem, useCloudList, useIsCloudOnly } from '../../lib/attempts/use-cloud-downloads';
import { useAskForData } from './use-may-fetch';

export const noIds: readonly string[] = [];

/** The same ids stay the same array: a list makes a new one for every change of a row, and that is no news. */
export function useSameIds(ids: readonly string[]) {
  const key = ids.join(' ');
  return useMemo(() => (key ? key.split(' ') : noIds), [key]);
}

export type CloudLineStage =
  /** `count` is null until the whole list is known. */
  | { kind: 'idle'; count: number | null }
  | { kind: 'running'; hold: CloudHold; count: { number: number; total: number } | null }
  | { kind: 'failed'; count: number; isFull: boolean };

export type CloudLineState = {
  /** Null when there is nothing to say. */
  stage: CloudLineStage | null;
  onGet: () => void;
  onCancel: () => void;
};

/**
 * What a list says about all of its videos that are only in iCloud, and what a tap there does. The downloads belong to
 * the app, so they go on when the climber leaves the list. It only says a number that is about the whole list.
 */
export function useCloudLine(
  archive: Archive,
  /** Tells one list of videos from another. */
  scope: string,
  ids: readonly string[],
  loaded: readonly string[],
): CloudLineState {
  const { t } = useTranslation('video');
  const list = useCloudList(archive, scope, ids, loaded);
  const { waiting, fetching, done, failed, isRunning, isGathering, isExact, hold, cloudOnly, isFull } = list;
  const ask = useAskForData();
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const isWanted = () => isHere.current && archive.current();
  /** Said once at the start and once at the end. The count moves too often to say it each time. */
  const getAll = async () => {
    const count = isExact ? new Set([...failed, ...cloudOnly]).size : null;
    const answer = await ask(isWanted, count);
    if (answer !== 'no' && isWanted()) {
      cloudDownloads(archive).gather(scope, ids, answer === 'data');
      announceQueued(count === null ? t('cloud.gettingSome') : t('cloud.started', { count }));
    }
  };
  const allowData = async () => {
    const answer = await ask(isWanted, isGathering ? null : waiting.length + fetching.length);
    if (answer === 'data' && isWanted()) {
      cloudDownloads(archive).allowData(scope, ids);
    }
  };
  const isCancelled = useRef(false);
  const cancel = () => {
    isCancelled.current = true;
    cloudDownloads(archive).cancelAll(scope, ids);
  };

  const total = waiting.length + fetching.length + done.length + failed.length;
  const wasRunning = useRef(isRunning);
  useEffect(() => {
    if (wasRunning.current === isRunning) {
      return;
    }
    wasRunning.current = isRunning;
    const wasStopped = isCancelled.current;
    isCancelled.current = false;
    // They stopped it themselves, so there is no end to tell them about.
    if (isRunning || wasStopped) {
      return;
    }
    if (failed.length) {
      announceQueued(isFull ? t('cloud.full') : t('cloud.failed', { count: failed.length }));
    } else if (done.length) {
      announceQueued(t('cloud.finished', { count: done.length }));
    }
  }, [isRunning]);

  const stageOf = (): CloudLineStage | null => {
    if (isRunning) {
      const number = Math.min(done.length + failed.length + 1, total);
      return { kind: 'running', hold, count: isGathering ? null : { number, total } };
    }
    if (failed.length) {
      return { kind: 'failed', count: failed.length, isFull };
    }
    return cloudOnly.length >= worthSaying ? { kind: 'idle', count: isExact ? cloudOnly.length : null } : null;
  };
  // While one runs, the only thing left to get is a yes to mobile data.
  return { stage: stageOf(), onGet: () => void (isRunning ? allowData() : getAll()), onCancel: cancel };
}

/** What the line says, the word on the button that gets videos, and if there is something to stop. */
export function useLineWords(stage: CloudLineStage): { words: string; get: string | null; canCancel: boolean } {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  if (stage.kind === 'idle') {
    const { count } = stage;
    const words = count === null ? t('cloud.some') : t('cloud.only', { count });
    return { words, get: t('cloud.getAll'), canCancel: false };
  }
  if (stage.kind === 'failed') {
    const { count, isFull } = stage;
    const words = isFull ? t('cloud.full') : t('cloud.failed', { count });
    return { words, get: common('actions.retry'), canCancel: false };
  }
  const { count, hold } = stage;
  if (hold === 'data') {
    return { words: t('cloud.onData'), get: t('cloud.useData'), canCancel: true };
  }
  const getting = count ? t('cloud.getting', count) : t('cloud.gettingSome');
  return { words: hold === 'offline' ? t('cloud.offline') : getting, get: null, canCancel: true };
}

/** How one row of that list stands, also for its accessibility label. Null for a video that is on the phone. */
export function useCloudMarkWords(archive: Archive, id: string): string | null {
  const { t } = useTranslation('video');
  const item = useCloudItem(archive, id);
  const isCloudOnly = useIsCloudOnly(archive, id);
  switch (item?.state) {
    case 'fetching':
      return t('cloud.percent', { percent: Math.floor((item.fraction ?? 0) * 100) });
    case 'waiting':
      return item.hold ? t('cloud.paused') : t('cloud.next');
    case 'failed':
      return t('cloud.notHere');
    default:
      return isCloudOnly ? t('cloud.inCloud') : null;
  }
}

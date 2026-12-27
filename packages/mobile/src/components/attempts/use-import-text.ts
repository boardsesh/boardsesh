import type { TFunction } from 'i18next';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { announceQueued } from '../../lib/announce-queued';
import type { ImportJob } from '../../lib/attempts/import-job-state';

type ImportText = { text: string; detail?: string; failed?: boolean };

function textOf(t: TFunction<'video'>, job: ImportJob, isBrief = false): ImportText {
  const { phase, slots, total, repeats, copies } = job;
  const whyCopied = () => {
    switch (copies?.reason) {
      case 'access':
        return t('linking.copyingOff', { count: total });
      case 'cloud':
        return t('linking.copyingCloud', { count: total });
      case 'unsupported':
        return t('linking.copying', { count: total });
      default:
        return undefined;
    }
  };
  if (phase === 'choosing') {
    return { text: total ? t('bulk.arriving.getting', { count: total }) : t('bulk.arriving.opening') };
  }
  if (phase === 'importing') {
    const open = slots.filter(({ state }) => state !== 'failed');
    const goesOn = isBrief ? undefined : t('bulk.arriving.keepsGoing', { count: total });
    const still = Platform.OS === 'ios' ? t('bulk.arriving.waiting') : t('bulk.arriving.copying');
    return {
      text: t('bulk.importing', { index: Math.min(total, total - slots.length + 1), total }),
      detail: open.some(({ slow }) => slow) ? still : (whyCopied() ?? goesOn),
    };
  }
  const count = slots.length;
  if (!count) {
    const again = repeats ? t('bulk.arriving.repeats', { count: repeats }) : null;
    // With Photos turned off it was said while they came in.
    const isTold = !copies?.count || copies.reason === 'access';
    const made = isTold ? null : t('linking.copied', { count: copies.count });
    return { text: made ?? again ?? '', detail: made && again ? again : undefined };
  }
  if (slots.some(({ problem }) => problem === 'full')) {
    return { text: t('bulk.arriving.full'), failed: true };
  }
  const offline = slots.filter(({ problem }) => problem === 'offline').length;
  if (offline) {
    return { text: t('bulk.arriving.offline', { count: offline }), failed: true };
  }
  if (slots.every(({ problem }) => problem === 'lost')) {
    return { text: t('bulk.arriving.lost', { count }), failed: true };
  }
  const isDamaged = slots.every(({ problem }) => problem === 'damaged');
  const text = isDamaged ? t('bulk.arriving.unreadable', { count }) : t('bulk.arriving.missed', { count });
  return { text, failed: true };
}

/**
 * What there is to say about an import, in one or two lines. Never a guess at the time left. Brief leaves out that
 * they can close the screen, for a row beside a video that needs the room.
 */
export function useImportText(job: ImportJob, isBrief = false) {
  const { t } = useTranslation('video');
  return textOf(t, job, isBrief);
}

/**
 * Says out loud what an import has to say, once. For the screen that stays while the row comes and goes with the
 * list, the player and the climbs. A row that reads itself out would do it again on each of them. The count moves
 * too often to say it each time.
 */
export function useSpokenImport(job: ImportJob | null, isInFront: boolean) {
  const { t } = useTranslation('video');
  const spoken = useRef<string | null>(null);
  const said = job && textOf(t, job);
  const news = said && (said.detail ?? (job?.phase === 'done' ? said.text : null));
  useEffect(() => {
    if (isInFront && spoken.current !== news) {
      spoken.current = news;
      if (news) {
        announceQueued(news);
      }
    }
  }, [news, isInFront]);
}

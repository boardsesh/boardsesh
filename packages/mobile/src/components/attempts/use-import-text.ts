import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import type { ImportJob } from '../../lib/attempts/import-job-state';

/** What there is to say about an import, in one or two lines. Never a guess at the time left. */
export function useImportText({ phase, slots, total, repeats, copies }: ImportJob) {
  const { t } = useTranslation('video');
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
    const still = Platform.OS === 'ios' ? t('bulk.arriving.waiting') : t('bulk.arriving.copying');
    return {
      text: t('bulk.importing', { index: Math.min(total, total - slots.length + 1), total }),
      detail: open.some(({ slow }) => slow) ? still : (whyCopied() ?? t('bulk.arriving.keepsGoing', { count: total })),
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

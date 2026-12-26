import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import type { ImportJob } from '../../lib/attempts/import-job-state';

/** What there is to say about an import, in one or two lines. Never a guess at the time left. */
export function useImportText({ phase, slots, total, repeats }: ImportJob) {
  const { t } = useTranslation('video');
  if (phase === 'choosing') {
    return { text: t('bulk.arriving.getting') };
  }
  if (phase === 'importing') {
    const open = slots.filter(({ state }) => state !== 'failed');
    const still = Platform.OS === 'ios' ? t('bulk.arriving.waiting') : t('bulk.arriving.copying');
    return {
      text: t('bulk.importing', { index: Math.min(total, total - slots.length + 1), total }),
      detail: open.some(({ slow }) => slow) ? still : undefined,
    };
  }
  const count = slots.length;
  if (!count) {
    return { text: t('bulk.arriving.repeats', { count: repeats }) };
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

import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { useConfirm } from '../../providers/dialog-provider';
import type { Run } from './use-one-at-a-time';

type Options = { archive: Archive; run: Run; done: () => void };

/** One video of which this phone and the climber's own storage both can have a copy. */
export function usePersonalCopies({ archive, run, done }: Options) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const { sync } = archive;

  const drop = (action: 'evict' | 'removeRemote', { id }: Attempt) =>
    void run(async () => {
      if (!sync?.enabled || !archive.current()) {
        return;
      }
      const isHere = action === 'evict';
      const label = isHere ? t('personal.evict') : t('personal.remove');
      const warning = Platform.OS === 'android' ? t('personal.verify') : null;
      const sure = await confirm({
        title: label,
        message: isHere ? [t('personal.evictBody'), warning].filter(Boolean).join(' ') : t('personal.removeBody'),
        confirmLabel: label,
        cancelLabel: common('actions.cancel'),
        destructive: true,
      });
      if (!sure || !archive.current() || archive.sync !== sync || !sync.enabled) {
        return;
      }
      await sync[action](id);
      if (archive.current()) {
        done();
      }
    }, t('personal.clipFailed'));

  const exportOriginal = ({ id }: Attempt) =>
    void run(async () => {
      const sure = await confirm({
        title: t('storage.export'),
        message: t('storage.exportBody'),
        confirmLabel: t('storage.export'),
        cancelLabel: common('actions.cancel'),
      });
      if (!sure) {
        return;
      }
      const { shareAsync } = await import('expo-sharing');
      archive.films.lend(id);
      const uri = await archive.download(id);
      if (archive.current()) {
        await shareAsync(uri, { mimeType: 'video/mp4' });
      }
    }, t('attempts.unavailable'));

  return {
    evict: (clip: Attempt) => drop('evict', clip),
    removeRemote: (clip: Attempt) => drop('removeRemote', clip),
    exportOriginal,
  };
}

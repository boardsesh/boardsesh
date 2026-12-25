import { useTranslation } from 'react-i18next';
import { planRemoval, removeConfirmed } from '../../lib/attempts/cleanup';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { formatStorageSize } from '../../lib/format-storage-size';
import { useConfirm } from '../../providers/dialog-provider';
import { Button } from '../Button';

type Props = {
  archive: Archive;
  selected: Attempt[];
  run: (work: () => Promise<void>, message: string) => Promise<void>;
  clear: () => void;
};

export function ManageAttempts({ archive, selected, run, clear }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const one = selected.length === 1 ? selected[0] : null;

  const remove = (keep: boolean) =>
    void run(async () => {
      const plan = await planRemoval(archive, selected, keep);
      if (!archive.current()) {
        return;
      }
      if (plan.length === 0) {
        throw new Error('No device copies');
      }
      const yes = await confirm({
        title: keep ? t('storage.keepSelected') : t('storage.remove'),
        message: t('storage.removeBody', {
          number: plan.length,
          size: formatStorageSize(plan.reduce((sum, clip) => sum + clip.bytes, 0)),
        }),
        confirmLabel: t('storage.remove'),
        cancelLabel: t('storage.keepAll'),
        destructive: true,
      });
      if (yes && archive.current()) {
        await removeConfirmed(archive, plan);
        clear();
      }
    }, t('storage.removeFailed'));

  const exportOriginal = () =>
    void run(async () => {
      if (
        !one ||
        !(await confirm({
          title: t('storage.export'),
          message: t('storage.exportBody'),
          confirmLabel: t('storage.export'),
          cancelLabel: common('actions.cancel'),
        }))
      ) {
        return;
      }
      const { shareAsync } = await import('expo-sharing');
      const uri = await archive.download(one.id);
      if (archive.current()) {
        await shareAsync(uri, { mimeType: 'video/mp4' });
      }
    }, t('attempts.unavailable'));

  return (
    <>
      {one ? <Button title={t('storage.export')} onPress={exportOriginal} variant="text" /> : null}
      {selected.some((clip) => clip.outcome === 'send') ? (
        <Button title={t('storage.keepSelected')} onPress={() => remove(true)} variant="tonal" />
      ) : null}
      {selected.every((clip) => clip.local && !clip.cloud) ? (
        <Button title={t('storage.remove')} onPress={() => remove(false)} role="destructive" variant="text" />
      ) : null}
    </>
  );
}

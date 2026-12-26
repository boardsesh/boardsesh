import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { useConfirm } from '../../providers/dialog-provider';
import { Button } from '../Button';
import type { CloudProgress } from './FromCloud';
import type { Run } from './use-one-at-a-time';
import { useRemoval } from './use-removal';
import { KeepCopies } from './KeepCopies';

type Props = {
  archive: Archive;
  selected: Attempt[];
  displayed: readonly Attempt[];
  run: Run;
  tell: (progress: CloudProgress | null) => void;
  begin: () => AbortController;
  clear: () => void;
};

export function ManageAttempts({ archive, selected, displayed, run, tell, begin, clear }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const one = selected.length === 1 ? selected[0] : null;

  const chosen = new Set(selected.map((clip) => clip.id));
  const canKeep =
    displayed.some((clip) => chosen.has(clip.id) && clip.outcome === 'send' && clip.local) &&
    displayed.some(
      (clip) => !chosen.has(clip.id) && clip.outcome === 'try' && clip.local && !clip.cloud && !clip.transferPending,
    );
  const sync = archive.sync;
  const canRemoveRemote = one?.local && sync?.enabled && (one.cloud || one.transferPending);
  const personal = (action: 'evict' | 'removeRemote' | 'download') =>
    void run(async () => {
      if (!one || !sync?.enabled || !archive.current()) {
        return;
      }
      if (action === 'download') {
        await archive.download(one.id);
      } else {
        const label = action === 'evict' ? t('personal.evict') : t('personal.remove');
        const warning = Platform.OS === 'android' ? t('personal.verify') : null;
        const message =
          action === 'evict' ? [t('personal.evictBody'), warning].filter(Boolean).join(' ') : t('personal.removeBody');
        const sure = await confirm({
          title: label,
          message,
          confirmLabel: label,
          cancelLabel: common('actions.cancel'),
          destructive: true,
        });
        if (!sure || !archive.current() || archive.sync !== sync || !sync.enabled) {
          return;
        }
        await sync[action](one.id);
      }
      if (archive.current()) {
        clear();
      }
    }, t('personal.clipFailed'));

  const askRemoval = useRemoval(archive, run, begin);
  const remove = (keep: boolean) => askRemoval({ selected, displayed, keep, done: clear });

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
      archive.films.lend(one.id);
      const uri = await archive.download(one.id);
      if (archive.current()) {
        await shareAsync(uri, { mimeType: 'video/mp4' });
      }
    }, t('attempts.unavailable'));

  return (
    <>
      {one?.cloud && sync?.enabled && !one.local ? (
        <Button title={t('personal.pin')} onPress={() => personal('download')} variant="tonal" />
      ) : null}
      {canRemoveRemote ? (
        <>
          {one.canEvict ? (
            <Button title={t('personal.evict')} onPress={() => personal('evict')} variant="text" />
          ) : null}
          <Button
            title={t('personal.remove')}
            onPress={() => personal('removeRemote')}
            role="destructive"
            variant="text"
          />
        </>
      ) : null}
      <KeepCopies archive={archive} selected={selected} run={run} tell={tell} begin={begin} clear={clear} />
      {one && (!one.link || one.isKept) ? (
        <Button title={t('storage.export')} onPress={exportOriginal} variant="text" />
      ) : null}
      {canKeep ? <Button title={t('storage.keepSelected')} onPress={() => remove(true)} variant="tonal" /> : null}
      {selected.every((clip) => (clip.local || clip.link) && !clip.cloud && !clip.transferPending) ? (
        <Button title={t('storage.remove')} onPress={() => remove(false)} role="destructive" variant="text" />
      ) : null}
    </>
  );
}

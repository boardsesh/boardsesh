import { useTranslation } from 'react-i18next';
import { VideoLibraryError } from '../../../modules/video-intake/src/library-contract';
import { copySizes, dropCopy, keepCopy } from '../../lib/attempts/copies';
import { VideoChanged } from '../../lib/attempts/link-version';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { formatStorageSize } from '../../lib/format-storage-size';
import { useConfirm } from '../../providers/dialog-provider';
import { Button } from '../Button';
import type { CloudProgress } from './FromCloud';
import { costsData } from './use-may-fetch';
import { linkedProblem } from './linked-problem';
import type { Run } from './use-one-at-a-time';
import { usePhotoAccess } from './use-photo-access';

type Props = {
  archive: Archive;
  selected: readonly Attempt[];
  run: Run;
  tell: (progress: CloudProgress | null) => void;
  /** This goes away while it is busy, so whoever shows it stops the copying when the climber leaves. */
  begin: () => AbortController;
  clear: () => void;
};

const idOf = ({ id }: Attempt) => id;

/** For videos that stay in the climber's own photos: a copy in Boardsesh, only because they ask for it. */
export function KeepCopies({ archive, selected, run, tell, begin, clear }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const { access } = usePhotoAccess();
  const fresh = selected.filter(({ link, isKept }) => link === 'here' && !isKept);
  const old = selected.filter(({ link, isCopyOld }) => link === 'here' && isCopyOld);
  const kept = selected.filter(({ isKept }) => isKept);

  const make = (clips: readonly Attempt[], title: string) =>
    void run(
      async () => {
        const ids = clips.map(idOf);
        const stopping = begin();
        const { bytes, inCloud } = await copySizes(archive, ids);
        const isCostly = inCloud > 0 && (await costsData());
        if (stopping.signal.aborted) {
          return;
        }
        const sure = await confirm({
          title,
          message: [
            bytes > 0 && t('copy.size', { size: formatStorageSize(bytes) }),
            inCloud > 0 && t('copy.inCloud', { count: inCloud }),
            isCostly && t('linked.dataBody'),
            t('copy.stays'),
          ]
            .filter(Boolean)
            .join(' '),
          confirmLabel: title,
          cancelLabel: common('actions.cancel'),
        });
        if (!sure || !archive.current()) {
          return;
        }
        const stop = () => stopping.abort();
        try {
          for (const id of ids) {
            await keepCopy(archive, id, {
              signal: stopping.signal,
              onProgress: (fraction) => tell(fraction < 1 ? { fraction, stop } : null),
            });
            tell(null);
          }
          clear();
        } catch (failure) {
          if (!(failure instanceof VideoLibraryError) || failure.code !== 'cancelled') {
            throw failure;
          }
        } finally {
          tell(null);
        }
      },
      (failure) =>
        failure instanceof VideoChanged ? t('copy.changed') : (linkedProblem(failure, t, access) ?? t('copy.failed')),
    );

  const drop = () =>
    void run(async () => {
      const sure = await confirm({
        title: t('copy.remove'),
        message: t('copy.removeBody', { size: formatStorageSize(kept.reduce((sum, { bytes }) => sum + bytes, 0)) }),
        confirmLabel: t('copy.remove'),
        cancelLabel: common('actions.cancel'),
        destructive: true,
      });
      if (!sure || !archive.current()) {
        return;
      }
      for (const { id } of kept) {
        await dropCopy(archive, id);
      }
      clear();
    }, t('copy.removeFailed'));

  return (
    <>
      {fresh.length > 0 ? (
        <Button title={t('copy.keep')} onPress={() => make(fresh, t('copy.keep'))} variant="tonal" />
      ) : null}
      {old.length > 0 ? (
        <Button title={t('copy.update')} onPress={() => make(old, t('copy.update'))} variant="tonal" />
      ) : null}
      {kept.length > 0 ? <Button title={t('copy.remove')} onPress={drop} variant="text" /> : null}
    </>
  );
}

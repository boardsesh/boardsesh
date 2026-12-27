import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { planRemoval, removeConfirmed } from '../../lib/attempts/cleanup';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { formatStorageSize } from '../../lib/format-storage-size';
import { useConfirm } from '../../providers/dialog-provider';
import type { Run } from './use-one-at-a-time';

type Request = {
  selected: readonly Attempt[];
  displayed?: readonly Attempt[];
  /** Removes the other tries instead, and keeps these. */
  keep?: boolean;
  done: () => void;
};

/** Removes attempts after saying what goes for good and what stays in the climber's photos. */
export function useRemoval(archive: Archive, run: Run, begin: () => AbortController) {
  const { t } = useTranslation('video');
  const confirm = useConfirm();
  return useCallback(
    ({ selected, displayed, keep = false, done }: Request) =>
      void run(async () => {
        const { signal } = begin();
        const plan = await planRemoval(archive, selected, keep, displayed);
        if (!archive.current() || signal.aborted) {
          return;
        }
        if (plan.length === 0) {
          throw new Error('No device copies');
        }
        const last = plan.filter(({ isLastCopy }) => isLastCopy);
        const own = plan.filter(({ isElsewhere, isLastCopy }) => !isElsewhere && !isLastCopy);
        const linked = plan.length - own.length - last.length;
        const sizeOf = (clips: typeof plan) => formatStorageSize(clips.reduce((sum, { bytes }) => sum + bytes, 0));
        const yes = await confirm({
          title: keep ? t('storage.keepSelected') : t('storage.remove'),
          message: [
            own.length > 0 && t('storage.removeBody', { number: own.length, size: sizeOf(own) }),
            last.length > 0 && t('storage.removeLast', { count: last.length, size: sizeOf(last) }),
            linked > 0 && t('storage.removeLinked', { count: linked }),
          ]
            .filter(Boolean)
            .join(' '),
          confirmLabel: t('storage.remove'),
          cancelLabel: t('storage.keepAll'),
          destructive: true,
        });
        if (yes && archive.current()) {
          await removeConfirmed(archive, plan);
          done();
        }
      }, t('storage.removeFailed')),
    [archive, run, begin, confirm, t],
  );
}

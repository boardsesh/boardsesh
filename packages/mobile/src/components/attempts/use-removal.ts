import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { planRemoval, removeConfirmed } from '../../lib/attempts/cleanup';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { useConfirm } from '../../providers/dialog-provider';
import { removalWords } from './removal-words';
import type { Run } from './use-one-at-a-time';

type Request = { selected: readonly Attempt[]; done: () => void };

/** Removes attempts after saying what goes for good and what stays in the climber's photos. */
export function useRemoval(archive: Archive, run: Run, begin: () => AbortController) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  return useCallback(
    ({ selected, done }: Request) =>
      void run(async () => {
        const { signal } = begin();
        const plan = await planRemoval(archive, selected);
        if (!archive.current() || signal.aborted) {
          return;
        }
        if (plan.length === 0) {
          throw new Error('No device copies');
        }
        const yes = await confirm({
          ...removalWords(plan, selected, t),
          confirmLabel: t('storage.remove'),
          cancelLabel: common('actions.cancel'),
          destructive: true,
        });
        if (yes && archive.current()) {
          await removeConfirmed(archive, plan);
          done();
        }
      }, t('storage.removeFailed')),
    [archive, run, begin, confirm, t, common],
  );
}

import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { hapticSelection } from '../../lib/haptics';
import type { Run } from '../attempts/use-one-at-a-time';

/** All of them or none. Never writes to the logbook: only what these videos are called here changes. */
export const markAs = (archive: Archive, ids: readonly string[], outcome: Attempt['outcome']) =>
  archive.change(ids, (id) => archive.edit(id, { outcome }));

type Selected = { archive: Archive; selected: readonly Attempt[]; run: Run; done: () => void };

/** Makes all that is selected sends, or attempts. */
export function useMarkSelected({ archive, selected, run, done }: Selected) {
  const { t } = useTranslation('video');
  return (outcome: Attempt['outcome']) =>
    void run(async () => {
      await markAs(
        archive,
        selected.map(({ id }) => id),
        outcome,
      );
      done();
    }, t('attempts.changeFailed'));
}

/** Makes an attempt a send, or a send an attempt. The video plays on meanwhile. */
export function useMarkAttempt(
  archive: Archive,
  attempt: Attempt,
  onMarked: (attempt: Attempt) => void,
  tell: (words: string) => void,
) {
  const { t } = useTranslation('video');
  const isMarking = useRef(false);
  return useCallback(async () => {
    if (isMarking.current) {
      return;
    }
    isMarking.current = true;
    const outcome = attempt.outcome === 'send' ? 'try' : 'send';
    try {
      await markAs(archive, [attempt.id], outcome);
      if (archive.current()) {
        hapticSelection();
        onMarked({ ...attempt, outcome });
        announceQueued(outcome === 'send' ? t('bulk.ascent') : t('bulk.attempt'));
      }
    } catch {
      tell(t('attempts.changeFailed'));
    } finally {
      isMarking.current = false;
    }
  }, [archive, attempt, onMarked, tell, t]);
}

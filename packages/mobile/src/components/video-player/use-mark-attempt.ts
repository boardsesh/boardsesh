import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { hapticSelection } from '../../lib/haptics';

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
      await archive.update(attempt.id, { outcome });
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

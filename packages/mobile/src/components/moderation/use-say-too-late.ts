import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useTell } from '../../hooks/use-tell';
import type { AnswerTrouble } from '../../lib/moderation/use-review-queue';

/** Says it when a decision found nothing waiting, and there is no card left to say it on. */
export function useSayTooLate(): (trouble: AnswerTrouble | null) => void {
  const { t } = useTranslation('video');
  const tell = useTell();
  return useCallback(
    (trouble) => {
      if (trouble === 'gone' || trouble === 'unsure') {
        void tell(t('review.tooLate'), trouble === 'gone' ? t('review.notSaved') : undefined);
      }
    },
    [tell, t],
  );
}

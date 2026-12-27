import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { LookReason } from '../../lib/video-post/needs-a-look';

/** Why a send has a page, in words. Null when there is nothing to say. */
export function useLookWords() {
  const { t } = useTranslation('video');
  return useCallback(
    (reasons: readonly LookReason[]): string | null => {
      const words: Record<LookReason, string> = {
        finish: t('sendBatch.look.finish'),
        crop: t('sendBatch.look.crop'),
        long: t('sendBatch.look.long'),
        changed: t('sendBatch.look.changed'),
        log: t('sendBatch.look.log'),
        unsure: t('sendBatch.look.unsure'),
      };
      return reasons.map((reason) => words[reason]).join(' ') || null;
    },
    [t],
  );
}

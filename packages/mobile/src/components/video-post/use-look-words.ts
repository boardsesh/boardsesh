import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { LookReason } from '../../lib/video-post/needs-a-look';

/**
 * What is wrong with a send that needs a look, in one line. The other reasons need no words: the page asks for the
 * finish itself, and crop and trim are marked where they are.
 */
export function useLookWords() {
  const { t } = useTranslation('video');
  return useCallback(
    (reasons: readonly LookReason[]): { line: string; isAboutLog: boolean } | null => {
      if (reasons.includes('changed')) {
        return { line: t('sendBatch.changed'), isAboutLog: false };
      }
      if (reasons.includes('log')) {
        return { line: t('sendBatch.look.log'), isAboutLog: true };
      }
      return reasons.includes('unsure') ? { line: t('sendBatch.look.unsure'), isAboutLog: true } : null;
    },
    [t],
  );
}

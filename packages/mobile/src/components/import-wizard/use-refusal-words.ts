import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { RefusalKey } from '../../lib/attempts/import-wizard/filed-videos';

/** Why Undo left a video where it is, in the climber's words. */
export function useRefusalWords() {
  const { t } = useTranslation('video');
  return useCallback(
    (reason: RefusalKey) =>
      ({
        posted: t('wizard.refused.posted'),
        posting: t('wizard.refused.posting'),
        edited: t('wizard.refused.edited'),
        deleted: t('wizard.refused.deleted'),
        stored: t('wizard.refused.stored'),
        notFiled: t('wizard.refused.notFiled'),
        failed: t('wizard.refused.failed'),
      })[reason],
    [t],
  );
}

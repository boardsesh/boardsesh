import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useChoose } from '../providers/dialog-provider';

/** Says one thing, with one button. For pages that cover the app's own messages on iOS, such as the players. */
export function useTell(): (title: string, message?: string) => Promise<void> {
  const choose = useChoose();
  const { t } = useTranslation('common');
  return useCallback(
    async (title, message) => {
      const options = [{ value: 'ok', label: t('actions.ok'), cancel: true }];
      await choose({ title, message, options, cancelValue: 'ok' });
    },
    [choose, t],
  );
}

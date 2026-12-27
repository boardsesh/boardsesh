import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { LinkAnswer, LinkQuestion } from '../../lib/attempts/link-picked';
import { formatStorageSize } from '../../lib/format-storage-size';
import { visitAppSettings } from '../../lib/visit-app-settings';
import { useChoose } from '../../providers/dialog-provider';

/** Nothing is stored twice before the climber said so, and heard what that takes. */
export function useLinkQuestions() {
  const { t } = useTranslation('video');
  const choose = useChoose();
  return useCallback(
    async ({ about, count, bytes }: LinkQuestion): Promise<LinkAnswer> => {
      const { title, message } = {
        access: { title: t('linking.accessTitle', { count }), message: t('linking.accessBody') },
        room: { title: t('linking.roomTitle', { count }), message: t('linking.roomBody') },
        many: { title: t('linking.manyTitle', { count }), message: t('linking.manyBody') },
      }[about];
      const space = bytes === null ? t('linking.copySpace') : t('linking.copySize', { size: formatStorageSize(bytes) });
      const answer = await choose<Exclude<LinkAnswer, 'again'> | 'settings'>({
        title,
        message: `${message} ${space}`,
        options: [
          ...(about === 'access'
            ? [
                { value: 'access' as const, label: t('linked.giveAccess') },
                // Apple's own screen only takes videos one by one.
                { value: 'settings' as const, label: t('linking.giveAll') },
              ]
            : []),
          { value: 'copy', label: t('linking.copy') },
          { value: 'leave', label: t('linking.leave'), cancel: true },
        ],
        cancelValue: 'leave',
      });
      if (answer !== 'settings') {
        return answer;
      }
      await visitAppSettings();
      return 'again';
    },
    [choose, t],
  );
}

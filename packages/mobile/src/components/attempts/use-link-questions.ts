import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { LinkAnswer, LinkQuestion } from '../../lib/attempts/link-picked';
import { useChoose } from '../../providers/dialog-provider';

/** Nothing is stored twice before the climber said so. */
export function useLinkQuestions() {
  const { t } = useTranslation('video');
  const choose = useChoose();
  return useCallback(
    ({ about, count, canGiveAccess }: LinkQuestion) => {
      const words = {
        access: { title: t('linking.accessTitle', { count }), message: t('linking.accessBody') },
        room: { title: t('linking.roomTitle', { count }), message: t('linking.roomBody') },
        many: { title: t('linking.manyTitle', { count }), message: t('linking.manyBody') },
      }[about];
      return choose<LinkAnswer>({
        ...words,
        options: [
          ...(canGiveAccess ? [{ value: 'access' as const, label: t('linked.giveAccess') }] : []),
          { value: 'copy', label: t('linking.copy') },
          { value: 'leave', label: t('linking.leave'), cancel: true },
        ],
        cancelValue: 'leave',
      });
    },
    [choose, t],
  );
}

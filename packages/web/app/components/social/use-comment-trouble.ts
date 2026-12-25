import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { readCommentRefusal } from '@boardsesh/graphql/errors';
import { useSnackbar } from '@/app/components/providers/snackbar-provider';

/** Says why a comment did not go up: the server's own reason when it has one, and `otherwise` when nobody knows. */
export function useCommentTrouble(): (error: unknown, otherwise: string) => void {
  const { t } = useTranslation('common');
  const { showMessage } = useSnackbar();
  return useCallback(
    (error, otherwise) => {
      const reasons = {
        words: t('comment.refused.words'),
        off: t('comment.refused.off'),
        stopped: t('comment.refused.stopped'),
        // The rules are for comments on videos, and those are only in the app.
        rules: otherwise,
        gone: t('comment.refused.gone'),
        parentGone: t('comment.refused.parentGone'),
      };
      const refusal = readCommentRefusal(error);
      showMessage(refusal ? reasons[refusal] : otherwise, 'error');
    },
    [showMessage, t],
  );
}

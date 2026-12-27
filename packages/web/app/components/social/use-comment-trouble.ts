import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { readCommentRefusal } from '@boardsesh/graphql/errors';
import { useSnackbar } from '@/app/components/providers/snackbar-provider';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { extractGraphQLErrorCode, isSignInRequiredError } from '@/app/lib/graphql/extract-error-message';

/** Says why a comment did not go up: the server's own reason when it has one, and `otherwise` when nobody knows. */
export function useCommentTrouble(): (error: unknown, otherwise: string) => void {
  const { t } = useTranslation('common');
  const { showMessage } = useSnackbar();
  const { isAuthenticated } = useWsAuthToken();
  return useCallback(
    (error, otherwise) => {
      const reasons = {
        words: t('comment.refused.words'),
        off: t('comment.refused.off'),
        stopped: t('comment.refused.stopped'),
        // www shows a comment on a log's video with the log, and can't show the rules it needs.
        rules: t('comment.refused.rules'),
        gone: t('comment.refused.gone'),
        parentGone: t('comment.refused.parentGone'),
      };
      const refusal = readCommentRefusal(error);
      if (refusal) {
        showMessage(reasons[refusal], 'error');
      } else if (!isAuthenticated || isSignInRequiredError(error)) {
        // Their sign-in ended while the page was open.
        showMessage(t('auth.mustBeSignedIn'), 'error');
      } else {
        showMessage(extractGraphQLErrorCode(error) === 'RATE_LIMITED' ? t('comment.busy') : otherwise, 'error');
      }
    },
    [showMessage, isAuthenticated, t],
  );
}

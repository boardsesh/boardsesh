import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { CommentTrouble } from '../../lib/comments/comment-trouble';

/**
 * What to say beside a comment that did not go up. Nothing for `rules`, because then the rules open. `isOnLog`: a
 * climber who was stopped can't write on a log with a video either, but the video is not what they have in front of
 * them there.
 */
export function useCommentTroubleWords(trouble: CommentTrouble | null, isOnLog = false): string | null {
  const { t } = useTranslation('common');
  const { t: you } = useTranslation('you');
  const words = useMemo<Record<CommentTrouble, string | null>>(
    () => ({
      words: t('comment.refused.words'),
      off: t('comment.refused.off'),
      stopped: isOnLog ? t('comment.refused.stoppedLog') : t('comment.refused.stopped'),
      rules: null,
      gone: t('comment.refused.gone'),
      parentGone: t('comment.refused.parentGone'),
      offline: t('comment.offline'),
      busy: t('comment.busy'),
      audience: t('comment.audienceNotChanged'),
      failed: you('mobile.comments.sendError'),
    }),
    [t, you, isOnLog],
  );
  return trouble && words[trouble];
}

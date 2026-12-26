import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

/** "2 likes · 1 comment", with nothing said about a zero. Null when there is nothing to say. */
export function useSocialWords(): (likes: number, comments: number) => string | null {
  const { t } = useTranslation('session');
  const { t: common } = useTranslation('common');
  return useCallback(
    (likes, comments) =>
      [
        likes > 0 ? t('mobile.climberLogs.likeCount', { count: likes }) : null,
        comments > 0 ? common('comment.count', { count: comments }) : null,
      ]
        .filter((part) => part !== null)
        .join(' · ') || null,
    [t, common],
  );
}

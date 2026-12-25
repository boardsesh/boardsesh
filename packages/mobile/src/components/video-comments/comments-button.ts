import type { TFunction } from 'i18next';
import type { RailButton } from '../video-player/VideoRail';

/** The comments on the rail: a word until there is something to count. A screen reader gets the whole number. */
export const commentsButton = (
  count: number,
  onPress: () => void,
  t: TFunction<'video'>,
  common: TFunction<'common'>,
): RailButton => ({
  key: 'comments',
  icon: 'comment',
  label: t('comments.title'),
  spoken: count > 0 ? common('comment.count', { count }) : t('comments.title'),
  count: count || undefined,
  onPress,
});

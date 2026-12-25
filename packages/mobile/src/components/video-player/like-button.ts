import type { TFunction } from 'i18next';
import type { VideoLike } from '../../lib/climb-videos/video-likes';
import type { RailButton } from './VideoRail';

/** The heart on the rail. `t` is of `video`, and `feedText` of `feed`, which has the words every other heart says. */
export const likeButton = (
  { liked, count }: VideoLike,
  onPress: () => void,
  t: TFunction<'video'>,
  feedText: TFunction<'feed'>,
): RailButton => ({
  key: 'like',
  icon: liked ? 'favorite.fill' : 'favorite',
  label: t('player.like'),
  spoken: liked
    ? feedText('socialActions.removeUpvoteWithCount', { count })
    : feedText('socialActions.upvoteWithCount', { count }),
  // Nobody needs to read a zero. The word is there instead, as it is under Compare.
  count: count || undefined,
  selected: liked,
  onPress,
});

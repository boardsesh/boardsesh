import { useTranslation } from 'react-i18next';
import { CardActionRow, type CardAction } from '../CardActionRow';

type Props = {
  climbs: number;
  reels: number;
  onPost: () => void;
  onReview: () => void;
};

/** Name both destinations when the two counts can refer to different selections. */
export function SavedVideoActions({ climbs, reels, onPost, onReview }: Props) {
  const { t } = useTranslation('video');
  const instagram: CardAction | undefined =
    reels > 0
      ? {
          title: t('yours.reviewInstagram', { count: reels }),
          variant: climbs ? 'text' : 'tonal',
          onPress: onReview,
          ignoreContainerSafeArea: true,
        }
      : undefined;
  if (!climbs) {
    return instagram ? <CardActionRow primary={instagram} /> : null;
  }
  const post = climbs > 1 ? t('yours.post', { number: climbs }) : t('post.post');
  const title = instagram ? t('yours.postToBoardsesh', { number: climbs }) : post;
  return (
    <CardActionRow
      align={instagram ? 'end' : 'start'}
      primary={{ title, variant: 'tonal', onPress: onPost, ignoreContainerSafeArea: true }}
      secondary={instagram}
    />
  );
}

import { memo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { ClimbVideo } from '../../lib/video-post/climb-video-requests';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { attemptDate } from '../attempts/attempt-view';
import { isLargeText } from '../attempts/review-metrics';
import { PosterCard } from '../climb-videos/LogVideoPicture';
import { useVideoWords } from '../climb-videos/use-video-words';
import { formatClock } from '../video-compare/format-clock';

export type PostedElsewhere = {
  video: ShownVideo;
  row: Pick<ClimbVideo, 'angle' | 'isMirror' | 'postedAt'>;
};

type PostedElsewhereRowProps = { posted: PostedElsewhere; onOpen: (posted: PostedElsewhere) => void };

/** A posted video of theirs that this phone has no copy of. There is nothing to select. */
export const PostedElsewhereRow = memo(function PostedElsewhereRow({ posted, onOpen }: PostedElsewhereRowProps) {
  const { video, row } = posted;
  const { t, i18n } = useTranslation('video');
  const { systemColors } = useTheme();
  const words = useVideoWords()(video);
  // With large text these lines wrap. The space before a dot does not break, so no line starts with one.
  const dot = isLargeText(useWindowDimensions().fontScale) ? '\u00a0· ' : ' · ';
  const title = [t('attempts.shared'), t('compare.angle', { angle: row.angle }), row.isMirror && t('attempts.mirror')]
    .filter(Boolean)
    .join(dot);
  const line = [
    attemptDate(Date.parse(row.postedAt), i18n.language),
    video.seconds === null ? null : formatClock(video.seconds),
    words?.short,
  ]
    .filter(Boolean)
    .join(dot);
  return (
    <ArtRow
      art={
        <View style={[styles.picture, { backgroundColor: systemColors.fill }]}>
          <PosterCard video={video} />
        </View>
      }
      artSize="regular"
      title={title}
      subtitle={line}
      onPress={() => onOpen(posted)}
      accessibilityLabel={t('attempts.watch', { label: [title, line].join(', ') })}
      testID="posted-elsewhere"
    />
  );
});

const styles = StyleSheet.create({
  picture: { width: 44, height: 56, borderRadius: borderRadius.sm, overflow: 'hidden' },
});

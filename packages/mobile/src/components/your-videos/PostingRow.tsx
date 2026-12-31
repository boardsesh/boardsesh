import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { PostingNow } from '../../lib/video-post/posting-now';
import { usePostingNow } from '../../lib/video-post/use-posting-now';
import type { PostingClimb } from '../../lib/video-post/use-video-posts';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { OfflineDownloadProgressBar } from '../board-discovery/OfflineDownloadProgressBar';
import { Icon } from '../Icon';
import { InsetGroupedCell } from '../InsetGroupedCell';
import { Text } from '../Text';
import { usePostingWords } from './use-posting-words';

type PostingRowViewProps = {
  posting: PostingNow;
  /** Null while something else is going on. */
  onOpen: (() => void) | null;
};

/** How everything they are posting is doing, in one row. What can be done about it is on the sheet it opens. */
export const PostingRowView = memo(function PostingRowView({ posting, onOpen }: PostingRowViewProps) {
  const { systemColors, brandColors } = useTheme();
  const { title, detail, isDetailWrong, spoken } = usePostingWords()(posting);
  const isWrong = posting.failed > 0;
  const done = posting.percent === null ? null : posting.percent / 100;
  // One line and a track in every state, so what is under the row stays where it is. Undefined only keeps the room.
  const fraction = posting.onTheirWay > 0 ? done : undefined;
  return (
    <InsetGroupedCell position="only">
      <ArtRow
        art={
          <Icon
            name={isWrong ? 'warning' : 'video'}
            size={22}
            color={isWrong ? brandColors.error : systemColors.accent}
          />
        }
        artSize="regular"
        title={title}
        subtitle={
          <View style={styles.under}>
            <Text variant="subheadline" numeric color={isDetailWrong ? brandColors.error : systemColors.secondaryLabel}>
              {detail}
            </Text>
            <OfflineDownloadProgressBar fraction={fraction} isTrackClear />
          </View>
        }
        accessory="chevron"
        onPress={onOpen ?? undefined}
        accessibilityLabel={spoken}
        testID="videos-posting"
      />
    </InsetGroupedCell>
  );
});

/** Hears every percent itself, so the list around it is not drawn again for one. Nothing while nothing is posting. */
export function PostingRow({
  project,
  onOpen,
}: Pick<PostingRowViewProps, 'onOpen'> & { project?: PostingClimb | null }) {
  const posting = usePostingNow(project);
  return posting ? <PostingRowView posting={posting} onOpen={onOpen} /> : null;
}

const styles = StyleSheet.create({ under: { gap: spacing[1] } });

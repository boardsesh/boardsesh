import { memo, useCallback } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { GymPickRow } from '@boardsesh/graphql/operations';
import { usePlaylistCoverGrade, playlistCoverGradeProps } from '../../../lib/playlists/playlist-cover-grade';
import { playlistCoverRenderProps, resolvePlaylistCoverRender } from '../../../lib/playlists/playlist-cover-board';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { Card } from '../../Card';
import { NavigationChevron } from '../../NavigationChevron';
import { gradeCoverAccessibilityLabel, PlaylistCoverArt } from '../../playlist/PlaylistCoverArt';
import { Text } from '../../Text';

/** From here the words don't fit beside the cover. */
const STACKED_FONT_SCALE = 1.35;

/** A gym's only pick, over the whole width: on a shelf, one cover leaves the rest of the row empty. */
export const HomeGymPick = memo(function HomeGymPick({
  pick,
  onOpen,
}: {
  pick: GymPickRow;
  onOpen: (pick: GymPickRow, position: number) => void;
}) {
  const { t } = useTranslation('feed');
  const { t: tPlaylists } = useTranslation('playlists');
  const { systemColors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const isStacked = fontScale >= STACKED_FONT_SCALE;
  const { board, playlist } = pick;
  const gradeProps = playlistCoverGradeProps(playlist.boardType, playlist.gradeSummary);
  const coverGrade = usePlaylistCoverGrade(gradeProps);
  const eyebrow = t('mobile.home.sections.gym.picks');
  const climbs = tPlaylists('detail.climbCount', { count: playlist.climbCount });
  const open = useCallback(() => onOpen(pick, 0), [onOpen, pick]);
  return (
    <Card
      onPress={open}
      accessibilityLabel={[
        eyebrow,
        playlist.name,
        coverGrade ? gradeCoverAccessibilityLabel(coverGrade, tPlaylists) : null,
        climbs,
      ]
        .filter(Boolean)
        .join(', ')}
    >
      <View style={isStacked ? styles.stacked : styles.beside} testID="home-gym-pick">
        <PlaylistCoverArt
          coverId={playlist.uuid}
          color={playlist.color ?? undefined}
          icon={playlist.icon ?? undefined}
          surface="card104"
          {...playlistCoverRenderProps(
            resolvePlaylistCoverRender(playlist.boardType, playlist.coverClimbs?.[0], {
              boardName: board.boardType,
              layoutId: board.layoutId,
              sizeId: board.sizeId,
              setIds: board.setIds,
              angle: board.angle,
            }),
          )}
          {...gradeProps}
        />
        <View style={isStacked ? styles.words : [styles.words, styles.fill]}>
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {eyebrow}
          </Text>
          <Text variant="title3" emphasized numberOfLines={3}>
            {playlist.name}
          </Text>
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {climbs}
          </Text>
        </View>
        {isStacked ? null : <NavigationChevron />}
      </View>
    </Card>
  );
});

const styles = StyleSheet.create({
  beside: { flexDirection: 'row', alignItems: 'center', gap: spacing[4] },
  stacked: { alignItems: 'flex-start', gap: spacing[3] },
  words: { minWidth: 0, gap: spacing[1] },
  fill: { flex: 1 },
});

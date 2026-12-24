import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { BetaVideoCard } from '../play-drawer/BetaVideoCard';
import { Text } from '../Text';
import { climbLine } from '../video-compare/climb-line';
import { HostedVideoCard } from './HostedVideoCard';
import type { UserVideoItem } from './use-user-videos';
import { useVideoWords } from './use-video-words';
import { VIDEO_CARD_WIDTH } from './VideoCardFace';

const ON_THEIR_PAGE = { page: 'climber', isNamedBelow: true } as const;

type VideoGridCellProps = {
  item: UserVideoItem;
  /**
   * Which climb goes under a link too. Off for whoever only gets links here, whose grid stays as it was. A
   * video posted here always says it, because its card leaves that to the words under it.
   */
  areLinksNamed: boolean;
  onOpen: (video: ShownVideo) => void;
};

/** One card of the See all grid, with its climb under it. */
export const VideoGridCell = memo(function VideoGridCell({ item, areLinksNamed, onOpen }: VideoGridCellProps) {
  return (
    <View style={styles.cell}>
      {item.kind === 'video' ? (
        <HostedVideoCard video={item.video} on={ON_THEIR_PAGE} onOpen={onOpen} />
      ) : (
        <BetaVideoCard link={item.link.betaLink} />
      )}
      {areLinksNamed || item.kind === 'video' ? <Below item={item} /> : null}
    </View>
  );
});

function Below({ item }: Pick<VideoGridCellProps, 'item'>) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const wordsFor = useVideoWords();
  const { systemColors, brandColors } = useTheme();
  const read = () => {
    if (item.kind === 'link') {
      const { climbName, betaLink } = item.link;
      const angle = betaLink.angle === null ? null : t('compare.angle', { angle: betaLink.angle });
      return { name: climbName, line: angle, isWrong: false };
    }
    const { climb, stage } = item.video;
    const words = wordsFor(item.video);
    return {
      name: climb.name ?? t('card.yours'),
      line: words?.short ?? climbLine(climb, formatGrade, t),
      isWrong: stage.kind === 'failed' || stage.kind === 'taken-down',
    };
  };
  const { name, line, isWrong } = read();
  // A hosted card says all of this in its own label.
  const isSaid = item.kind === 'video';
  return (
    <View
      style={styles.below}
      accessibilityElementsHidden={isSaid}
      importantForAccessibility={isSaid ? 'no-hide-descendants' : 'auto'}
    >
      <Text variant="caption1" color={systemColors.label} numberOfLines={1}>
        {name ?? ' '}
      </Text>
      {/* Wraps rather than cutting a grade. */}
      <Text variant="caption2" numeric color={isWrong ? brandColors.error : systemColors.secondaryLabel}>
        {line ?? ' '}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  cell: { flex: 1, alignItems: 'center', marginBottom: spacing[3] },
  below: { width: VIDEO_CARD_WIDTH, paddingTop: spacing[1] },
});

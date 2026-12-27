import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isPosting, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { hapticSelection } from '../../lib/haptics';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import type { BetaVideos } from './use-beta-videos';
import { useVideoWords } from './use-video-words';

/** As tall as the button, so the cards stay where they are when there is one. */
const LINE_HEIGHT = 20;

type VideosLineProps = Pick<BetaVideos, 'items' | 'inTheLine' | 'isKnown' | 'isError' | 'refetch'> & {
  onSeeWhy: (video: ShownVideo) => void;
  /** Everything they are posting. The words themselves open it. */
  onSeePosting?: () => void;
};

/**
 * One line above a climb's cards: how many videos there are, or how the climber's own is doing. The words
 * replace the count, so the cards under it stay where they are. Words that need more room than one line
 * take it, because a cut sentence says less than cards that move.
 */
export function VideosLine({ items, inTheLine, isKnown, isError, refetch, onSeeWhy, onSeePosting }: VideosLineProps) {
  const { t } = useTranslation('session');
  const { t: video } = useTranslation('video');
  const { systemColors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const wordsFor = useVideoWords();
  const words = inTheLine && wordsFor(inTheLine);

  const resolveAction = (): { label: string; onPress: () => void } | null => {
    if (!inTheLine || !words) {
      return isError ? { label: t('mobile.betaVideos.retry'), onPress: refetch } : null;
    }
    const { id } = inTheLine;
    switch (words.action) {
      case 'try-again':
        return { label: video('sent.tryAgain'), onPress: () => videoPostActions.tryAgain(id) };
      case 'post-now':
        return { label: video('sent.postNow'), onPress: () => videoPostActions.allowMobileData(id) };
      case 'see-why':
        return { label: video('card.seeWhy'), onPress: () => onSeeWhy(inTheLine) };
      case 'remove':
        return { label: video('sent.remove'), onPress: () => videoPostActions.discard(id) };
      case null:
        return null;
    }
  };
  const action = resolveAction();
  // Blank rather than a number that is about to change. The line keeps its height.
  const count = isKnown ? t('mobile.betaVideos.videoCount', { count: items.length }) : ' ';
  const failed = isError ? t('mobile.betaVideos.errorTitle') : null;
  const hasHosted = items.some(({ kind }) => kind === 'video');
  // What one that is on its way needs is on the sheet with all of them.
  const isAboutPosting = inTheLine !== null && isPosting(inTheLine);
  const line = (
    <Text variant="footnote" numeric color={systemColors.secondaryLabel} accessibilityLabel={words?.spoken}>
      {words?.line ?? failed ?? count}
    </Text>
  );
  return (
    <View style={[styles.row, hasHosted && { minHeight: LINE_HEIGHT * fontScale }]}>
      {words && onSeePosting && isAboutPosting ? (
        <PressableSurface
          onPress={() => {
            hapticSelection();
            onSeePosting();
          }}
          feedback="opacity"
          // The line is one row of small text, and the cards under it have taps of their own.
          hitSlop={{ top: spacing[3], bottom: spacing[2] }}
          accessibilityRole="button"
          accessibilityLabel={words.spoken}
          accessibilityHint={video('postingNow.hint')}
          style={styles.words}
        >
          {line}
        </PressableSurface>
      ) : (
        <View style={styles.words}>{line}</View>
      )}
      {action ? (
        <TextAction
          label={action.label}
          onPress={() => {
            hapticSelection();
            action.onPress();
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing[2],
    marginBottom: spacing[2],
  },
  words: { flexShrink: 1 },
});

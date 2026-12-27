import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import type { Size } from '../video-compare/stage-layout';
import { overVideo } from './over-video';
import { pageLayout } from './page-layout';

/** As tall as ✕ and ⋯, which it stands between. */
const ROW = 44;

/**
 * Whether this attempt is posted, between ✕ and ⋯. It is no part of the words on the page, so it stays when those
 * go away: nobody should have to wonder who can see what is playing. A screen reader has it from the name of the video.
 */
export function AttemptPill({ size, isPosted }: { size: Size; isPosted: boolean }) {
  const { t } = useTranslation('video');
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { top } = pageLayout({ width, height }, insets, size);
  return (
    <View
      style={[styles.row, { top, left: insets.left, right: insets.right }]}
      testID="attempt-pill"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.pill, overVideo.circle]}>
        {isPosted ? null : <Icon name="lock" size={14} weight="semibold" color={storyColors.progress} />}
        <CompareText variant="footnote" emphasized color={storyColors.progress} numberOfLines={1} style={styles.words}>
          {isPosted ? t('attempts.shared') : t('attemptPage.notPosted')}
        </CompareText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  /** A finger here is on the video. */
  row: {
    position: 'absolute',
    zIndex: 1,
    height: ROW,
    paddingHorizontal: 16 + ROW + spacing[2],
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    minHeight: 30,
    paddingHorizontal: spacing[3],
    borderRadius: borderRadius.full,
  },
  words: { flexShrink: 1 },
});

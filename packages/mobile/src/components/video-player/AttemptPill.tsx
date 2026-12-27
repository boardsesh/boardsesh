import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { borderRadius, spacing } from '../../theme/tokens';
import { useChromeIconButtonSize } from '../ChromeIconButton';
import { Icon } from '../Icon';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';
import type { Size } from '../video-compare/stage-layout';
import { overVideo } from './over-video';
import { pageLayout } from './page-layout';

/** What `PageTop` keeps free beside its buttons. */
const EDGE = 16;
const GAP = spacing[2];

/**
 * Whether this attempt is posted, between ✕ and the sound. In the middle of that, and words that don't fit end in "…",
 * so it is never under a button. It is no part of the words on the page, so it stays when those
 * go away: nobody should have to wonder who can see what is playing. A screen reader has it from the name of the video.
 */
export function AttemptPill({ size, isPosted }: { size: Size; isPosted: boolean }) {
  const { t } = useTranslation('video');
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const button = useChromeIconButtonSize();
  const { top } = pageLayout({ width, height }, insets, size);
  return (
    <View
      style={[
        styles.row,
        {
          top,
          height: button,
          left: insets.left + EDGE + button + GAP,
          // The sound and ⋯.
          right: insets.right + EDGE + 2 * (button + GAP),
        },
      ]}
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
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none',
  },
  pill: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    minHeight: 30,
    paddingHorizontal: spacing[3],
    borderRadius: borderRadius.full,
  },
  words: { flexShrink: 1 },
});

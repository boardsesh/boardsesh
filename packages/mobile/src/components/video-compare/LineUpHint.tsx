import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { CompareMode } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { LineUp } from './use-line-up';

/** What to do, or why this moment can't be saved. */
export function LineUpHint({ mode, clash }: { mode: CompareMode; clash: LineUp['clash'] }) {
  const { t } = useTranslation('video');
  const hint = mode === 'ghost' ? t('lineUp.hintGhost') : t('lineUp.hint');
  const problem =
    clash &&
    (clash.reason === 'close'
      ? t('lineUp.tooClose', { number: clash.number })
      : t('lineUp.wrongOrder', { number: clash.number }));
  return (
    <View style={styles.hint} accessibilityLiveRegion="polite">
      <Text variant="subheadline" color={problem ? storyColors.error : storyColors.secondaryLabel} style={styles.text}>
        {problem ?? hint}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // Two lines tall, so the videos stay put when the words change.
  hint: { minHeight: 48, justifyContent: 'center', paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
  text: { textAlign: 'center' },
});

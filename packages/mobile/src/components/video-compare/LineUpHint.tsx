import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import type { CompareMode } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { STEP_TEXT_SCALE } from './compare-styles';

type LineUpHintProps = {
  mode: CompareMode;
  /** Why this moment can't be saved. */
  problem: string | null;
};

/** What to do, or why this moment can't be saved. */
export function LineUpHint({ mode, problem }: LineUpHintProps) {
  const { t } = useTranslation('video');
  const hint = mode === 'ghost' ? t('lineUp.hintGhost') : t('lineUp.hint');
  const words = problem ?? hint;
  // Also when the step opens, because the button that had the focus is gone.
  // Queued, because a filmstrip says its new time just before this.
  useEffect(() => {
    announceQueued(words);
  }, [words]);
  // The hint keeps its room under a problem, so the videos stay put when the words change.
  return (
    <View style={styles.hint}>
      <View
        style={problem ? styles.unseen : null}
        accessibilityElementsHidden={problem !== null}
        importantForAccessibility={problem ? 'no-hide-descendants' : 'auto'}
      >
        <Text
          variant="subheadline"
          color={storyColors.secondaryLabel}
          style={styles.text}
          maxFontSizeMultiplier={STEP_TEXT_SCALE}
        >
          {hint}
        </Text>
      </View>
      {problem ? (
        <View style={styles.problem}>
          <Text
            variant="subheadline"
            color={storyColors.error}
            style={styles.text}
            maxFontSizeMultiplier={STEP_TEXT_SCALE}
          >
            {problem}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Two lines tall at least, which every problem fits in.
  hint: {
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[1],
    paddingBottom: spacing[2],
  },
  unseen: { opacity: 0 },
  problem: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[1],
    paddingBottom: spacing[2],
  },
  text: { textAlign: 'center' },
});

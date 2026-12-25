import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import type { CompareMode } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { TextAction } from '../TextAction';
import { COMPARE_TEXT_SCALE } from './compare-styles';
import { CompareText } from './CompareText';
import type { LineUp, LineUpDone } from './use-line-up';

type LineUpHintProps = Pick<LineUp, 'clashes' | 'done' | 'undo'> & { mode: CompareMode };

/** What to do, what lining up here would replace, or what just happened and the way back. */
export function LineUpHint({ mode, clashes, done, undo }: LineUpHintProps) {
  const { t } = useTranslation('video');
  const hint = mode === 'ghost' ? t('lineUp.hintGhost') : t('lineUp.hint');
  const whatHappened = (last: LineUpDone) => {
    if (last.did === 'removed') {
      return t('lineUp.removed');
    }
    if (last.did === 'replaced') {
      const { numbers } = last;
      return numbers.length > 1
        ? t('lineUp.didReplaceMany', { count: numbers.length })
        : t('lineUp.didReplace', { number: numbers[0] });
    }
    return last.did === 'changed'
      ? t('lineUp.didChange', { number: last.number })
      : t('lineUp.didLineUp', { number: last.number });
  };
  const words = () => {
    if (clashes.length > 0) {
      return clashes.length > 1
        ? t('lineUp.clashMany', { count: clashes.length })
        : t('lineUp.clash', { number: clashes[0] });
    }
    return done ? whatHappened(done) : hint;
  };
  const shown = words();
  const canUndo = done !== null && clashes.length === 0;
  // Also when the step opens, because the button that had the focus is gone.
  // Queued, because a filmstrip says its new time just before this.
  // `done` as well: the same words twice are two things that happened.
  useEffect(() => {
    announceQueued(shown);
  }, [shown, done]);
  // The hint keeps its room under everything else, so the videos stay put when the words change.
  return (
    <View style={styles.hint}>
      <View style={styles.unseen} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <CompareText variant="subheadline" style={styles.text}>
          {hint}
        </CompareText>
      </View>
      <View style={styles.words}>
        <CompareText
          variant="subheadline"
          color={clashes.length > 0 ? storyColors.label : storyColors.secondaryLabel}
          style={[styles.text, styles.shown]}
        >
          {shown}
        </CompareText>
        {canUndo ? (
          <TextAction label={t('lineUp.undo')} onPress={undo} maxFontSizeMultiplier={COMPARE_TEXT_SCALE} />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Two lines tall at least, which everything but the hint fits in.
  hint: {
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[1],
    paddingBottom: spacing[2],
  },
  unseen: { opacity: 0 },
  words: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[4],
    paddingHorizontal: spacing[4],
    paddingTop: spacing[1],
    paddingBottom: spacing[2],
  },
  shown: { flexShrink: 1 },
  text: { textAlign: 'center' },
});

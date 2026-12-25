import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import type { CompareMode } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { TextAction } from '../TextAction';
import { COMPARE_TEXT_SCALE } from './compare-styles';
import { CompareText } from './CompareText';
import { useClashWords } from './use-clash-words';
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
    if (last.did === 'changed') {
      return t('lineUp.didChange', { number: last.number });
    }
    return last.isOnly ? t('lineUp.didLineUpFirst') : t('lineUp.didLineUp', { number: last.number });
  };
  const clash = useClashWords(clashes);
  const shown = clash ?? (done ? whatHappened(done) : hint);
  const canUndo = done !== null && clash === null;
  // Words that only come back are not said: "Move 2 lined up" would sound like it happened again.
  // Queued, because a filmstrip says its new time just before this.
  const said = useRef<{ clash: string | null; done: LineUpDone | null } | null>(null);
  useEffect(() => {
    const before = said.current;
    said.current = { clash, done };
    // The first time as well, because the button that had the focus is gone.
    if (!before || (clash !== null && clash !== before.clash) || (clash === null && done && done !== before.done)) {
      announceQueued(shown);
    }
  }, [clash, done, shown]);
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

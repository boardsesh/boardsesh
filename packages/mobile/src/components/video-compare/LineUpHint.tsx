import { useEffect, useRef } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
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

/** In larger letters the tip about the next move takes more than the two lines there are. */
const TIP_FITS = 1.3;
/** So does the longest hint, which would move the videos when it goes. */
const ZOOM_FITS = 1;

type LineUpHintProps = Pick<LineUp, 'clashes' | 'done' | 'undo'> & {
  mode: CompareMode;
  /** Nothing is lined up yet. */
  isFirst: boolean;
};

/** What to do, what lining up here would replace, or what just happened and the way back. */
export function LineUpHint({ mode, isFirst, clashes, done, undo }: LineUpHintProps) {
  const { t } = useTranslation('video');
  const { fontScale } = useWindowDimensions();
  const split = isFirst && fontScale <= ZOOM_FITS ? t('lineUp.hintZoom') : t('lineUp.hint');
  const hint = mode === 'ghost' ? t('lineUp.hintGhost') : split;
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
    return last.isOnly && fontScale <= TIP_FITS
      ? t('lineUp.didLineUpFirst')
      : t('lineUp.didLineUp', { number: last.number });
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
    // The first time and after Undo as well, because the button that had the focus is gone.
    if (!before || (clash === null ? done !== before.done : clash !== before.clash)) {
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

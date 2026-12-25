import { memo, useCallback, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { SharedValue } from 'react-native-reanimated';
import { SIDES, type Side } from '@boardsesh/video-compare';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import type { CompareMode } from '../../lib/video-compare/comparison';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { ValueSlider } from '../ValueSlider';
import { COMPARE_TEXT_SCALE } from './compare-styles';
import { CompareText } from './CompareText';

type CompareNamesProps = {
  mode: CompareMode;
  names: Record<Side, string>;
  waiting: Side | null;
  /** How strongly the first video shows over the second, 0 to 1. */
  fade: SharedValue<number>;
};

const FADE_STEP = 0.1;
/** One line of `caption1`. */
const BELOW = 16;
/** Past this the word under a name would run into the row below. */
const LARGE_TEXT = 1.3;

const roundFade = (raw: number) => {
  'worklet';
  return Math.round(raw / FADE_STEP) * FADE_STEP;
};
/** Clicks at off, half and full. */
const fadeNotch = (level: number) => {
  'worklet';
  return Math.round(level * 2);
};
const stepFade = (level: number, direction: 1 | -1) => Math.min(1, Math.max(0, level + direction * FADE_STEP));

/** Who is who, who is waiting, and in Ghost a slider between the two: towards a name shows that climber. */
export const CompareNames = memo(function CompareNames({ mode, names, waiting, fade }: CompareNamesProps) {
  const { t } = useTranslation('video');
  const reduceMotion = useReduceMotion();
  const { fontScale } = useWindowDimensions();
  const lineBelow = BELOW * Math.min(COMPARE_TEXT_SCALE, Math.max(1, fontScale));
  // Takes no room, so the name stays level with the slider, as long as the word fits there.
  const below = { height: lineBelow, marginBottom: fontScale > LARGE_TEXT ? 0 : -lineBelow };
  // The second name is at the slider's far end, so the slider holds how strongly that one shows.
  const [level, setLevel] = useState(() => 1 - fade.get());
  const change = useCallback(
    (next: number) => {
      fade.value = 1 - next;
      setLevel(next);
    },
    [fade],
  );
  const name = (side: Side) => (
    <CompareText variant="subheadline" emphasized color={storyColors.label} numberOfLines={1} style={styles.name}>
      {names[side]}
    </CompareText>
  );
  const wait = (side: Side) =>
    waiting === side ? (
      <CompareText variant="caption1" color={storyColors.secondaryLabel} numberOfLines={1}>
        {t('compare.waiting')}
      </CompareText>
    ) : null;
  if (mode === 'split') {
    return (
      <View style={styles.row}>
        {SIDES.map((side) => (
          <View key={side} style={[styles.row, styles.half]}>
            {name(side)}
            {wait(side)}
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={[styles.row, styles.ghost]}>
      <View style={styles.beside}>
        {name('a')}
        <View style={below}>{wait('a')}</View>
      </View>
      <View style={styles.slider}>
        <ValueSlider
          value={level}
          min={0}
          max={1}
          round={roundFade}
          notch={fadeNotch}
          adjust={stepFade}
          onLiveChange={change}
          onCommit={change}
          reduceMotion={reduceMotion}
          accessibilityLabel={t('compare.fade', { name: names.b })}
          touchTargetHeight={44}
          format={(value) => t('compare.fadeValue', { percent: Math.round(value * 100) })}
        />
      </View>
      <View style={[styles.beside, styles.trailing]}>
        {name('b')}
        <View style={below}>{wait('b')}</View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center' },
  half: { flex: 1, gap: spacing[2], paddingHorizontal: spacing[4] },
  // The slider counts from left to right in every language, so its names may not trade places.
  ghost: { direction: 'ltr', gap: spacing[3], paddingHorizontal: spacing[4] },
  // Shares of the row, so the slider never moves under a thumb when a name or "waiting" changes.
  slider: { flex: 4 },
  beside: { flex: 3 },
  trailing: { alignItems: 'flex-end' },
  name: { flexShrink: 1 },
});

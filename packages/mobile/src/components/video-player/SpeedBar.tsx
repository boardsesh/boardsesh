import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { FadeIn } from 'react-native-reanimated';
import { hapticSelection } from '../../lib/haptics';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { overVideo } from './over-video';
import { FADE_MS } from './use-fade';

/** Not ⅛: most videos are 30 pictures a second, so it would show about four. */
export const SPEEDS = [2, 1, 0.75, 0.5, 0.25] as const;
const LABELS = { 2: '2×', 1: '1×', 0.75: '¾', 0.5: '½', 0.25: '¼' } as const;
const speedOf = (rate: number) => SPEEDS.find((speed) => speed === rate) ?? 1;

/** "½×", where the number stands on its own. */
export const speedWithSign = (rate: number): string => `${LABELS[speedOf(rate)].replace('×', '')}×`;

function useSpokenSpeeds() {
  const { t } = useTranslation('video');
  return {
    2: t('player.speedDouble'),
    1: t('player.speedFull'),
    0.75: t('player.speedThreeQuarters'),
    0.5: t('player.speedHalf'),
    0.25: t('player.speedQuarter'),
  } as const;
}

type SpeedChipProps = { rate: number; disabled: boolean; onPress: () => void };

/** The speed there is. A tap opens all of them, with what else takes a move apart. */
export const SpeedChip = memo(function SpeedChip({ rate, disabled, onPress }: SpeedChipProps) {
  const { t } = useTranslation('video');
  const spoken = useSpokenSpeeds()[speedOf(rate)];
  const label = speedWithSign(rate);
  // Easy to forget at 2×, so it doesn't look like the rest.
  const isFast = rate > 1;
  const open = () => {
    hapticSelection();
    onPress();
  };
  return (
    <PressableSurface
      onPress={open}
      disabled={disabled}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={t('compare.speed')}
      accessibilityValue={{ text: spoken }}
      accessibilityState={{ disabled }}
      style={[styles.chip, isFast ? styles.chosen : overVideo.capsule]}
    >
      <LargeContentViewer title={label} onActivate={disabled ? undefined : open}>
        <Text
          variant="subheadline"
          emphasized
          color={isFast ? storyColors.ground : storyColors.progress}
          maxFontSizeMultiplier={1.3}
        >
          {label}
        </Text>
      </LargeContentViewer>
    </PressableSurface>
  );
});

type SpeedBarProps = { rate: number; disabled: boolean; onRate: (rate: number) => void };

/** Every speed one tap away. */
export const SpeedBar = memo(function SpeedBar({ rate, disabled, onRate }: SpeedBarProps) {
  const spoken = useSpokenSpeeds();
  return (
    <Animated.View entering={ENTERING} style={[styles.bar, overVideo.capsule]}>
      {SPEEDS.map((speed) => {
        const isChosen = speed === rate;
        const choose = () => {
          if (!isChosen) {
            hapticSelection();
            onRate(speed);
          }
        };
        return (
          <PressableSurface
            key={speed}
            onPress={choose}
            disabled={disabled}
            feedback="opacity"
            // The pill is lower than a finger needs, and the bar around it takes the rest.
            hitSlop={HIT}
            accessibilityRole="button"
            accessibilityLabel={spoken[speed]}
            accessibilityState={{ disabled, selected: isChosen }}
            style={[styles.speed, isChosen ? styles.chosen : null]}
          >
            <LargeContentViewer title={LABELS[speed]} onActivate={disabled ? undefined : choose}>
              <Text
                variant="subheadline"
                emphasized
                color={isChosen ? storyColors.ground : storyColors.label}
                maxFontSizeMultiplier={1.3}
              >
                {LABELS[speed]}
              </Text>
            </LargeContentViewer>
          </PressableSurface>
        );
      })}
    </Animated.View>
  );
});

export const ENTERING = FadeIn.duration(FADE_MS);
const PADDING = 3;
const HIT = { top: PADDING, bottom: PADDING };

const styles = StyleSheet.create({
  /** Shrinks on a narrow phone, so the buttons next to it keep their size. */
  bar: {
    width: 221,
    flexShrink: 1,
    height: 44,
    borderRadius: 22,
    padding: PADDING,
  },
  chip: { minWidth: 56, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  speed: { flex: 1, alignSelf: 'stretch', borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  chosen: { backgroundColor: storyColors.progress },
});

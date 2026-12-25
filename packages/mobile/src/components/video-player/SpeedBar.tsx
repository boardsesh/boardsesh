import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../lib/haptics';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

/** Not ⅛: most videos are 30 pictures a second, so it would show about four. */
export const SPEEDS = [2, 1, 0.75, 0.5, 0.25] as const;
const LABELS = { 2: '2×', 1: '1×', 0.75: '¾', 0.5: '½', 0.25: '¼' } as const;

type SpeedBarProps = { rate: number; disabled: boolean; onRate: (rate: number) => void };

/** Every speed one tap away. Always there, so a climber never has to look for it. */
export const SpeedBar = memo(function SpeedBar({ rate, disabled, onRate }: SpeedBarProps) {
  const { t } = useTranslation('video');
  const spoken = {
    2: t('player.speedDouble'),
    1: t('player.speedFull'),
    0.75: t('player.speedThreeQuarters'),
    0.5: t('player.speedHalf'),
    0.25: t('player.speedQuarter'),
  } as const;
  return (
    <View style={styles.bar}>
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
    </View>
  );
});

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
    flexDirection: 'row',
    backgroundColor: storyColors.chromeFill,
  },
  speed: { flex: 1, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  chosen: { backgroundColor: storyColors.progress },
});

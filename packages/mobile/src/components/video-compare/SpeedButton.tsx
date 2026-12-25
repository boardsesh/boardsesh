import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../lib/haptics';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

/** In the order they are tapped through. From normal speed, slower comes first. */
const SPEEDS = [2, 1, 0.5, 0.25] as const;

type SpeedButtonProps = { rate: number; disabled?: boolean; onRate: (rate: number) => void };

/** The speed there is. A tap goes on to the next one. */
export const SpeedButton = memo(function SpeedButton({ rate, disabled = false, onRate }: SpeedButtonProps) {
  const { t } = useTranslation('video');
  const speed = t('compare.speedValue', { rate });
  const next = SPEEDS[(SPEEDS.findIndex((each) => each === rate) + 1) % SPEEDS.length];
  return (
    <PressableSurface
      onPress={() => {
        hapticSelection();
        onRate(next);
      }}
      disabled={disabled}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={t('compare.speed')}
      accessibilityValue={{ text: speed }}
      style={styles.speed}
    >
      <Text variant="subheadline" emphasized numeric color={storyColors.label} maxFontSizeMultiplier={1.3}>
        {speed}
      </Text>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  speed: {
    minWidth: 64,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: storyColors.chromeFill,
  },
});

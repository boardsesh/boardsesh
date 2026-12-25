import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../lib/haptics';
import { PLAYBACK_RATES } from '../../lib/video-compare/playback-rates';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

type SpeedButtonProps = { rate: number; plain?: boolean; disabled?: boolean; onRate: (rate: number) => void };

/** The speed there is. A tap goes on to the next one. */
export const SpeedButton = memo(function SpeedButton({
  rate,
  plain = false,
  disabled = false,
  onRate,
}: SpeedButtonProps) {
  const { t } = useTranslation('video');
  const speed = t('compare.speedValue', { rate });
  const next = PLAYBACK_RATES[(PLAYBACK_RATES.indexOf(rate) + 1) % PLAYBACK_RATES.length];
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
      style={[styles.speed, plain && styles.plain]}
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
  plain: { minWidth: 48, minHeight: 48, backgroundColor: 'transparent' },
});

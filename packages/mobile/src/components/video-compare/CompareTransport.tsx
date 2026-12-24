import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticSelection } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

const SPEEDS = [1, 0.5, 0.25] as const;
const FRAME_SECONDS = 1 / 30;

type CompareTransportProps = {
  phase: 'paused' | 'running' | 'ended';
  rate: number;
  looping: boolean;
  disabled: boolean;
  onToggle: () => void;
  onNudge: (seconds: number) => void;
  onRate: (rate: number) => void;
  onLoop: () => void;
};

function Button({
  icon,
  size = 22,
  target = 44,
  label,
  selected,
  disabled,
  onPress,
}: {
  icon: IconName;
  size?: number;
  target?: number;
  label: string;
  selected?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <PressableSurface
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      style={[styles.button, { width: target, height: target }, disabled ? styles.disabled : null]}
    >
      <LargeContentViewer title={label} onActivate={disabled ? undefined : onPress}>
        <Icon
          name={icon}
          size={size}
          weight="medium"
          color={selected ? storyColors.accent : storyColors.label}
          maxFontSizeMultiplier={1}
        />
      </LargeContentViewer>
      {selected ? <View style={styles.selectedDot} /> : null}
    </PressableSurface>
  );
}

/** Speed, one frame either way, play and loop. */
export const CompareTransport = memo(function CompareTransport({
  phase,
  rate,
  looping,
  disabled,
  onToggle,
  onNudge,
  onRate,
  onLoop,
}: CompareTransportProps) {
  const { t } = useTranslation('video');
  const speed = t('compare.speedValue', { rate });
  const nextSpeed = SPEEDS[(SPEEDS.findIndex((each) => each === rate) + 1) % SPEEDS.length];
  const main = {
    running: { icon: 'pause.fill', label: t('compare.pause') },
    paused: { icon: 'play.fill', label: t('compare.play') },
    ended: { icon: 'refresh', label: t('compare.playAgain') },
  } as const;
  return (
    <View style={styles.row}>
      <PressableSurface
        onPress={() => {
          hapticSelection();
          onRate(nextSpeed);
        }}
        disabled={disabled}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={t('compare.speed')}
        accessibilityValue={{ text: speed }}
        style={[styles.speed, disabled ? styles.disabled : null]}
      >
        <Text variant="subheadline" emphasized numeric color={storyColors.label} maxFontSizeMultiplier={1.3}>
          {speed}
        </Text>
      </PressableSurface>
      <Button
        icon="chevron.left"
        label={t('compare.frameBack')}
        disabled={disabled}
        onPress={() => onNudge(-FRAME_SECONDS)}
      />
      <Button
        icon={main[phase].icon}
        size={32}
        target={56}
        label={main[phase].label}
        disabled={disabled}
        onPress={onToggle}
      />
      <Button
        icon="chevron.right"
        label={t('compare.frameForward')}
        disabled={disabled}
        onPress={() => onNudge(FRAME_SECONDS)}
      />
      <Button
        icon="repeat"
        label={t('compare.loop')}
        selected={looping}
        disabled={disabled}
        onPress={() => {
          hapticSelection();
          onLoop();
        }}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
  },
  button: { alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
  speed: {
    minWidth: 64,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: storyColors.chromeFill,
  },
  selectedDot: {
    position: 'absolute',
    bottom: 4,
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: storyColors.accent,
  },
});

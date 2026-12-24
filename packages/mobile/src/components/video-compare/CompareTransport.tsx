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
import { FRAME_SECONDS } from './frames';

const SPEEDS = [1, 0.5, 0.25] as const;

/** For a video that can be heard. Left out, there is no button for it. */
export type TransportSound = { isOn: boolean; onToggle: () => void };

type CompareTransportProps = {
  phase: 'paused' | 'running' | 'ended';
  rate: number;
  looping: boolean;
  disabled: boolean;
  onToggle: () => void;
  onNudge: (seconds: number) => void;
  onRate: (rate: number) => void;
  onLoop: () => void;
  sound?: TransportSound | null;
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
      style={[styles.button, { width: target, height: target }]}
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

/** Speed, one frame either way, play, loop, and the sound where there is any. */
export const CompareTransport = memo(function CompareTransport({
  phase,
  rate,
  looping,
  disabled,
  onToggle,
  onNudge,
  onRate,
  onLoop,
  sound = null,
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
    <View style={[styles.row, sound ? styles.fuller : null]}>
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
        style={styles.speed}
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
      {sound ? (
        <Button
          icon={sound.isOn ? 'sound.on' : 'sound.off'}
          label={sound.isOn ? t('player.soundOff') : t('player.soundOn')}
          disabled={disabled}
          onPress={() => {
            hapticSelection();
            sound.onToggle();
          }}
        />
      ) : null}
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
  /** One more button has to fit on the narrowest phone. */
  fuller: { paddingHorizontal: spacing[3] },
  button: { alignItems: 'center', justifyContent: 'center' },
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
